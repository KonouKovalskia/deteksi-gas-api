import http from 'node:http';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { Guard, check, validId } from './guard.js';
import { Simulator } from './simulator.js';
import { httpBridge } from './esp32.js';
import { connectNeon, restore, autoBackup } from './backup.js';
import { config, mqttBridge, deliver, sender, owned, subscribe, pushStatus } from './channels.js';

const base = fileURLToPath(new URL('..', import.meta.url));
const token = () => randomBytes(32).toString('hex');
const hash = (s) => createHash('sha256').update(s).digest('hex');
const cookie = (req, k) =>
  req.headers.cookie
    ?.split(/;\s*/)
    .find((x) => x.startsWith(k + '='))
    ?.slice(k.length + 1);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.otf': 'font/otf',
};
function staticFile(root, path, res) {
  if (/^\/(masuk|riwayat(\/[\w-]+)?|perangkat)?$/.test(path)) path = '/index.html';
  check(/^\/[\w./+@-]+$/.test(path) && !path.includes('..'), 404);
  const file = resolve(root, '.' + path);
  check(
    file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile(),
    404,
    'Berkas belum tersedia',
  );
  res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
}
async function bodyOf(req) {
  if (req.method === 'GET') return {};
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 415);
  const chunks = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    check(n <= 8192, 413);
    chunks.push(chunk);
  }
  const b = JSON.parse(Buffer.concat(chunks).toString() || '{}');
  check(b && typeof b === 'object' && !Array.isArray(b));
  return b;
}
function exact(obj, ...keys) {
  check(Object.keys(obj).every((k) => keys.includes(k)));
}
function account(g, name, password) {
  const salt = token();
  g.run(
    'INSERT INTO accounts VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET hash=excluded.hash',
    name,
    name,
    salt + ':' + scryptSync(password, salt, 32).toString('hex'),
  );
}
export async function createApp({
  env = {}, demo = false, builtin = demo, file = ':memory:', now = Date.now, sendHttp = fetch,
} = {}) {
  check(!builtin || demo, 500, 'HTTP bawaan hanya tersedia untuk demo');
  const sim = (env.MODE || 'sim') === 'sim';
  check(sim || env.MODE === 'live', 500);
  const render = env.RENDER === 'true';
  check(!render || (!demo && ['sim', 'live'].includes(env.MODE) && env.ORIGIN?.startsWith('https://')),
    500, 'Render membutuhkan MODE eksplisit dan ORIGIN HTTPS');
  const origin = env.ORIGIN || 'http://127.0.0.1:8787',
    url = new URL(origin),
    secure = url.protocol === 'https:';
  const host = render ? '0.0.0.0' : env.BIND || '127.0.0.1';
  const port = render ? Number(env.PORT || 10000) : Number(url.port) || (secure ? 443 : 80);
  check(Number.isInteger(port) && port > 0 && port <= 65535, 500, 'PORT tidak valid');
  check(
    url.origin === origin && (secure || ((sim || env.KUNCI_ALAT) && host === '127.0.0.1' && url.hostname === '127.0.0.1')),
    500,
    'Gunakan HTTPS untuk LAN/live',
  );
  check(!demo || (sim && !secure && host === '127.0.0.1'), 500);
  const c = { ...config(env, sim), origin };
  const web = resolve(base, '../dashboard/build/web');
  const preview = demo && (env.PREVIEW_ONLY === 'yes' || !existsSync(resolve(web, 'index.html')));
  const root = preview ? resolve(base, 'test/preview') : web;
  const g = new Guard({ sim, file, location: env.LOCATION, now, telegram: !!(c.token && c.chat),
    email: !!(c.emailKey && c.emailFrom && c.emailTo) });
  const prefix = sim ? 'SIM_' : 'LIVE_';
  const operator = env[prefix + 'OPERATOR_PASSWORD'] || (!sim ? env.PASSWORD_ADMIN : null) ||
    (sim && !secure ? 'operator-demo' : null);
  const viewer = env[prefix + 'VIEWER_PASSWORD'] || (sim && !secure ? 'pemantau-demo' : null);
  const viewerOptional = !sim && !!env.KUNCI_ALAT;
  check(
    operator &&
      (viewer || viewerOptional) &&
      operator !== viewer &&
      ((sim && !secure) || [operator, viewer].every((p) => !p || p.length >= 12)) &&
      (!secure || [operator, viewer].every((p) => !['operator-demo', 'pemantau-demo'].includes(p))),
    500,
    'Konfigurasi akun diperlukan',
  );
  g.run('DELETE FROM sessions');
  account(g, 'operator', operator);
  if (viewer) account(g, 'pemantau', viewer);
  else {
    g.run("DELETE FROM subscriptions WHERE name='pemantau'");
    g.run("DELETE FROM accounts WHERE name='pemantau'");
  }
  const send = await sender(g, c, sendHttp);
  // Populate a fresh demo with deterministic synthetic history, using normal ingestion.
  const seed = sim && !g.last;
  const zero = g.now() - 300000;
  if (seed) g.now = () => zero;
  const simDevice = sim ? new Simulator(g) : null;
  if (seed) {
    for (let frame = 1; frame <= 150; frame++) {
      g.now = () => zero + frame * 2000;
      simDevice.sample();
    }
    g.now = now;
  }
  const device = !sim && env.KUNCI_ALAT ? httpBridge(g, env.KUNCI_ALAT) : null;
  const stopMqtt = sim || device ? null : await mqttBridge(g, c);
  const streams = new Set(),
    limits = new Map(),
    nonce = token();
  function limit(k, max, ms = 60000) {
    let entry = limits.get(k);
    if (!entry || entry.until <= now()) {
      entry = { n: 0, until: now() + ms };
      limits.set(k, entry);
    }
    check(++entry.n <= max, 429, 'Terlalu sering. Coba kembali nanti.');
  }
  function emit(s, type) {
    if (s.expiry <= now() || s.res.writableLength > 262144) {
      s.res.end();
      streams.delete(s);
      return;
    }
    s.res.write('event: ' + type + '\ndata: ' + JSON.stringify(g.snapshot()) + '\n\n');
  }
  g.signal = (type) => {
    for (const s of streams) emit(s, type);
  };
  const beat = setInterval(() => {
    for (const s of streams) {
      if (s.expiry <= now()) {
        s.res.end();
        streams.delete(s);
      } else s.res.write(': heartbeat\n\n');
    }
  }, 15000);
  let sending = false;
  const jobs = setInterval(async () => {
    if (sending) return;
    sending = true;
    try {
      await deliver(g, send);
    } catch {
      console.error('Antrean belum diproses');
    } finally {
      sending = false;
    }
  }, 1000);
  const clean = setInterval(() => {
    g.purge();
    for (const [k, v] of limits) if (v.until <= now()) limits.delete(k);
  }, 3600000);
  const tick = setInterval(() => {
    g.tick();
    simDevice?.tick();
  }, 50);
  const cookieName = 'lpg_' + (sim ? 'sim' : 'live');
  async function handle(req, res, provided) {
    const json = (obj, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
    );
    try {
      if (render && req.method === 'GET' && req.url === '/healthz')
        return json({ ok: true, ...(device ? { benchMonitor: 1, benchDetector: 1 } : {}) });
      check(req.headers.host === url.host, 403, 'Host tidak sesuai ORIGIN');
      if (render) check(req.headers['x-forwarded-proto'] === 'https', 403, 'HTTPS diperlukan');
      const target = new URL(req.url, origin);
      check(target.origin === origin, 403);
      const m = req.method,
        get = m === 'GET',
        post = m === 'POST',
        del = m === 'DELETE';
      if (device && post && target.pathname === '/api/alat') {
        const reply = device.post(req.headers['x-kunci-alat'], provided ?? (await bodyOf(req)));
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(reply);
      }
      if (!target.pathname.startsWith('/api/')) {
        check(get, 405);
        if (preview && ['/Inter-Variable.ttf', '/IBMPlexMono-Regular.ttf'].includes(target.pathname))
          return staticFile(resolve(base, '../dashboard/assets'), target.pathname, res);
        if (
          preview &&
          ['/bridge.js', '/sw.js', '/manifest.json', '/icon-192.png', '/icon-512.png'].includes(
            target.pathname,
          )
        )
          return staticFile(resolve(base, '../dashboard/web'), target.pathname, res);
        return staticFile(root, target.pathname, res);
      }
      check(target.pathname.startsWith('/api/v1/'), 404);
      const path = target.pathname.slice(7),
        q = Object.fromEntries(target.searchParams);
      const sid = hash(cookie(req, cookieName) || '');
      const user = g.one('SELECT * FROM sessions WHERE id=? AND expiry>?', sid, now());
      const login = path === '/session' && post;
      const loginToken = hash(nonce + (cookie(req, 'prelogin') || ''));
      const setCookie = (key, value, age) =>
        key +
        '=' +
        value +
        '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
        age +
        (secure ? '; Secure' : '');
      const describe = (u) => ({
        name: u.name,
        role: u.name,
        csrf: u.csrf,
        deviceId: g.device,
        source: sim ? 'Simulasi' : 'ESP32',
        demo: demo && !env.SIM_OPERATOR_PASSWORD,
      });
      if (path === '/session' && get) {
        if (user) return json(describe(user));
        const seed = token();
        res.setHeader('Set-Cookie', setCookie('prelogin', seed, 600));
        return json(describe({ name: null, csrf: hash(nonce + seed) }));
      }
      if (!login) check(user, 401, 'Silakan masuk kembali');
      if (!get) {
        check(
          req.headers.origin === origin &&
            req.headers['x-csrf-token'] === (login ? loginToken : user.csrf),
          403,
          'Origin atau CSRF tidak sah',
        );
        check(!login || cookie(req, 'prelogin'), 403);
      }
      const b = provided ?? (await bodyOf(req));
      check(b && typeof b === 'object' && !Array.isArray(b));
      if (login) {
        exact(b, 'name', 'password');
        limit('login:' + req.socket.remoteAddress, 10);
        check(typeof b.password === 'string' && b.password.length < 256 && validId(b.name));
        const acc = g.one('SELECT * FROM accounts WHERE name=?', b.name);
        const [salt, digest] = (acc?.hash || g.one('SELECT hash FROM accounts LIMIT 1').hash).split(':');
        const pass = scryptSync(b.password, salt, 32);
        check(
          timingSafeEqual(pass, Buffer.from(digest, 'hex')) && acc,
          401,
          'Nama pengguna atau kata sandi salah',
        );
        const raw = token(),
          session = { name: b.name, csrf: token() };
        g.run('INSERT INTO sessions VALUES(?,?,?,?)', hash(raw), b.name, session.csrf, now() + 28800000);
        res.setHeader('Set-Cookie', [setCookie(cookieName, raw, 28800), setCookie('prelogin', '', 0)]);
        return json(describe(session));
      }
      if (path === '/session' && del) {
        if (b.subscriptionId) {
          owned(g, user.name, b.subscriptionId);
          g.run('DELETE FROM subscriptions WHERE id=?', b.subscriptionId);
        }
        g.run('DELETE FROM sessions WHERE id=?', sid);
        for (const s of streams)
          if (s.sid === sid) {
            s.res.end();
            streams.delete(s);
          }
        res.setHeader('Set-Cookie', setCookie(cookieName, '', 0));
        return json({ ok: true });
      }
      function operatorOnly() {
        check(user.name === 'operator', 403, 'Khusus operator');
      }
      const d = '/devices/' + g.device;
      if (path === d + '/snapshot' && get) return json(g.snapshot());
      if (path === d + '/stream' && get) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const s = { sid, res, expiry: user.expiry };
        streams.add(s);
        res.on('close', () => streams.delete(s));
        emit(s, 'snapshot');
        return;
      }
      if (path === d + '/samples' && get) {
        exact(q, 'range');
        return json({ items: g.samples(q.range) });
      }
      if (path === d + '/events' && get) {
        exact(q, 'cursor', 'kind', 'day');
        return json(g.events(q));
      }
      if (device && path === d + '/usb' && post) {
        operatorOnly();
        return json({ reply: device.accept(b) });
      }
      if (path === d + '/commands' && post) {
        operatorOnly();
        exact(b, 'type', 'requestId');
        return json(g.submit(b, user.name), 202);
      }
      const found = path.match(/^\/(events|commands|incidents)\/([\w-]{1,80})(\/ack)?$/);
      if (found) {
        const [, kind, id, ack] = found;
        if (kind === 'incidents' && post && ack) {
          operatorOnly();
          exact(b);
          return json(g.ack(id, user.name));
        }
        if (get && !ack) {
          const obj =
            kind === 'incidents'
              ? g.incident(id)
              : kind === 'commands'
                ? g.command(id)
                : JSON.parse(g.one('SELECT data FROM events WHERE id=?', id)?.data || 'null');
          check(obj, 404, 'Detail tidak ditemukan');
          const ref = obj.ref || id;
          return json({
            ...obj,
            timeline: g
              .all('SELECT data FROM events WHERE ref=? ORDER BY rowid', ref)
              .map((r) => JSON.parse(r.data)),
          });
        }
      }
      if (path === '/sim/scenario' && post && sim) {
        operatorOnly();
        exact(b, 'scenario');
        simDevice.scenario(b.scenario);
        return json(g.snapshot());
      }
      if (path === '/push/subscriptions') {
        if (get) return json(pushStatus(g, user.name, c));
        if (post) {
          check(c.key, 503, 'VAPID belum tersedia');
          return json(subscribe(g, user.name, b), 201);
        }
        if (del) {
          owned(g, user.name, b.id);
          g.run('DELETE FROM subscriptions WHERE id=?', b.id);
          return json({ ok: true });
        }
      }
      if (path === '/notifications/test' && post) {
        operatorOnly();
        exact(b, 'channel');
        check(['email', 'telegram'].includes(b.channel));
        check(g[b.channel], 503, 'Kanal belum dikonfigurasi');
        limit('test:' + b.channel, 3);
        g.enqueue(b.channel, {
          title: '[UJI] LPG Guard',
          body: 'Uji pengiriman · ' + g.location + ' · ' + (sim ? 'Simulasi' : 'ESP32'),
          tag: randomUUID(), url: '/perangkat?tab=notifikasi',
        });
        return json({ status: 'QUEUED' }, 202);
      }
      if (path === '/push/test' && post) {
        exact(b, 'id');
        owned(g, user.name, b.id);
        check(c.key, 503, 'VAPID belum tersedia');
        limit('push:' + user.name, 3);
        g.enqueue(b.id, {
          title: '[UJI] LPG Guard',
          body: 'Uji notifikasi pribadi · ' + (sim ? 'Simulasi' : 'ESP32'),
          tag: randomUUID(),
          url: '/perangkat?tab=notifikasi',
        });
        return json({ status: 'QUEUED' }, 202);
      }
      check(false, 404, 'Rute tidak tersedia');
    } catch (e) {
      const status = e.status || (e instanceof SyntaxError || e.code === 'ERR_INVALID_URL' ? 400 : 500);
      if (status === 500) console.error('Permintaan gagal', e.code || e.name);
      if (!res.headersSent) json({ error: e.status ? e.message : 'Permintaan gagal' }, status);
      else res.end();
    }
  }
  let fastify, server;
  if (builtin) server = http.createServer((req, res) => handle(req, res));
  else {
    const Fastify = (await import('fastify')).default;
    fastify = Fastify({
      logger: false,
      bodyLimit: 8192,
      ...(secure && !render
        ? { https: { key: readFileSync(env.HTTPS_KEY), cert: readFileSync(env.HTTPS_CERT) } }
        : {}),
    });
    fastify.route({
      method: ['GET', 'POST', 'DELETE'],
      url: '/*',
      handler: async (req, reply) => {
        reply.hijack();
        if (req.method !== 'GET' && req.headers['content-type']?.split(';')[0] !== 'application/json') {
          reply.raw.writeHead(415);
          reply.raw.end();
          return;
        }
        await handle(req.raw, reply.raw, req.body ?? {});
      },
    });
    await fastify.ready();
    server = fastify.server;
  }
  return {
    g,
    server,
    preview,
    origin,
    listen: () =>
      new Promise((ok, fail) =>
        server.once('error', fail).listen(port, host, ok),
      ),
    async close() {
      for (const job of [tick, jobs, beat, clean]) clearInterval(job);
      for (const s of streams) s.res.end();
      await stopMqtt?.();
      if (server.listening)
        await new Promise((r) => {
          server.close(r);
          server.closeAllConnections();
        });
      while (sending) await new Promise((r) => setTimeout(r, 20));
      g.db.close();
    },
  };
}
export async function start() {
  const demo = process.argv.includes('--demo');
  const env = demo ? {} : { ...process.env };
  if (env.KUNCI_ALAT) {
    env.MODE ||= 'live';
    env.ORIGIN ||= env.RENDER_EXTERNAL_URL;
    // Legacy PASSWORD_ADMIN is resolved by createApp; demo credentials stay local.
    if (env.RENDER !== 'true' && !env.ORIGIN?.startsWith('https://')) {
      env.LIVE_OPERATOR_PASSWORD ||= env.PASSWORD_ADMIN || 'operator-demo';
      env.LIVE_VIEWER_PASSWORD ||= 'pemantau-demo';
    }
  }
  const neon = env.RENDER === 'true' && env.MODE === 'live' && env.DATABASE_URL;
  if (demo && process.env.RENDER === 'true') throw new Error('Demo lokal tidak tersedia di Render');
  if (!demo && env.RENDER === 'true' && env.MODE === 'live' && !neon)
    check(env.DATA_DIR && existsSync(env.DATA_DIR), 500, 'Isi DATABASE_URL atau pasang disk persisten di DATA_DIR');
  const stateDir = resolve(base, env.DATA_DIR || 'state');
  mkdirSync(stateDir, { recursive: true });
  const file = resolve(stateDir, env.MODE === 'live' ? 'live.sqlite' : 'sim.sqlite');
  const pool = neon ? await connectNeon(neon) : null;
  if (pool) await restore(pool, file);
  const app = await createApp({
    env,
    demo,
    builtin: demo && !existsSync(resolve(base, 'node_modules/fastify/package.json')),
    file,
  });
  const stopBackup = pool ? autoBackup(app.g, pool, file) : null;
  await app.listen();
  console.log(
    'LPG Guard · ' +
      app.origin +
      ' · ' +
      (app.g.sim ? 'Simulasi' : 'ESP32') +
      (app.preview ? ' · Pratinjau lokal' : ''),
  );
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    await stopBackup?.();
    await app.close();
    await pool?.end();
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await start();
