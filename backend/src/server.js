import {inspect} from './update.js';
import {DEFAULT_OTA_PUBLIC_KEY} from './ota-public.js';
import {createCloud} from './cloud.js';
import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store, RANGES } from './store.js';
import { createDemoSimulator } from './simulator.js';
import { createPush } from './push.js';
import { HttpError, fail } from './errors.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = resolve(HERE, '../../dashboard');
const COOKIE = 'lpg_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const sha = (s) => createHash('sha256').update(String(s)).digest();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

function safeEqual(a, b) {
  return timingSafeEqual(sha(a), sha(b));
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function sendJson(res, status, obj) {
  if (res.headersSent) return res.end();
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJson(req, limit = 8192) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') fail(415, 'Content-Type harus application/json.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'Permintaan terlalu besar.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    fail(400, 'JSON tidak valid.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Body harus berupa objek JSON.');
  return body;
}

export function createApp({
  env = {},
  demo = false,
  dataDir = null,
  cloud = null,
  now = Date.now,
  autoSim = true,
  simIntervalMs = 800,
  autoTick = true,
  onlineMs = 8000,
  commandTtlMs = 8000,
} = {}) {
  const location = env.LOCATION || 'Rumah Idaman';
  const deviceId = env.DEVICE_ID || 'esp32-01';
  const originConfig = String(env.ORIGIN || '').replace(/\/+$/, '');

  let key;
  let operator;
  let viewer;
  if (demo) {
    key = 'demo-key-tidak-dipakai-untuk-live';
    operator = 'operator-demo';
    viewer = 'pemantau-demo';
  } else {
    key = String(env.KUNCI_ALAT || '');
    if (key.length < 16) fail(500, 'KUNCI_ALAT wajib diisi minimal 16 karakter.');
    operator = String(env.LIVE_OPERATOR_PASSWORD || env.PASSWORD_ADMIN || '');
    viewer = String(env.LIVE_VIEWER_PASSWORD || '');
    if (!operator) fail(500, 'LIVE_OPERATOR_PASSWORD (atau PASSWORD_ADMIN) wajib diisi.');
    if (operator.length < 6) fail(500, 'Sandi operator minimal 6 karakter.');
    if (viewer && viewer.length < 6) fail(500, 'Sandi pemantau minimal 6 karakter.');
    if (viewer && viewer === operator) fail(500, 'Sandi operator dan pemantau harus berbeda.');
  }

  const accounts = new Map([['operator', { role: 'operator', password: operator }]]);
  if (viewer) accounts.set('pemantau', { role: 'viewer', password: viewer });

  // Stable database IDs, isolated from telemetry (1) and notifications (2).
  const team = new Map([['fijar', 11], ['faiz', 12], ['abdul', 13]]);
  for (const name of team.keys()) accounts.set(name, { role: 'operator' });
  const teamDigest = (name, secret) => sha('lpg-guard/team/v1/' + name + '/' + secret).toString('hex');
  const teamVersion = new Map();

  let filePath = null;
  if (!demo && dataDir) {
    mkdirSync(dataDir, { recursive: true });
    filePath = join(dataDir, 'live.json');
  }

  const push = createPush({ dataDir: demo ? null : dataDir, env, demo, cloud });
  let release;
  const store = new Store({ demo, filePath, now, location, deviceId, onlineMs, commandTtlMs });
  store.cloud = cloud;
  store.notify = (event) => {
    push.sendEvent(event, location, deviceId).catch((err) => console.error('Push gagal:', err?.message || err));
  };
  const simulator = demo ? createDemoSimulator(store, { auto: autoSim, intervalMs: simIntervalMs }) : null;
  if (simulator) store.simulator = simulator;

  const sessions = new Map();
  const streams = new Set();
  const loginLimits = new Map();

  function isSecure(req) {
    return Boolean(req.socket.encrypted) || req.headers['x-forwarded-proto'] === 'https';
  }

  function currentSession(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= now()) {
      sessions.delete(token);
      return null;
    }
    return session;
  }

  function checkOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return;
    const host = req.headers.host || '';
    const allowed = new Set([`http://${host}`, `https://${host}`]);
    if (originConfig) allowed.add(originConfig);
    if (!allowed.has(origin)) fail(403, 'Origin tidak diizinkan.');
  }

  function checkLoginRate(ip) {
    const t = now();
    let entry = loginLimits.get(ip);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + 60_000 };
      loginLimits.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > 25) fail(429, 'Terlalu banyak percobaan masuk. Coba lagi sebentar.');
  }

  function broadcast() {
    const payload = JSON.stringify(store.snapshot());
    for (const stream of streams) {
      if (stream.expiresAt <= now() || !sessions.has(stream.token)) {
        try {
          stream.res.end();
        } catch {
          // abaikan
        }
        streams.delete(stream);
        continue;
      }
      try {
        stream.res.write(`event: state\ndata: ${payload}\n\n`);
      } catch {
        streams.delete(stream);
      }
    }
  }

  store.onChange(broadcast);

  const tickTimer = autoTick ? setInterval(() => store.tick(), 250) : null;
  tickTimer?.unref?.();

  const heartbeat = setInterval(() => {
    for (const stream of streams) {
      if (stream.expiresAt <= now() || !sessions.has(stream.token)) {
        try {
          stream.res.end();
        } catch {
          // abaikan
        }
        streams.delete(stream);
        continue;
      }
      try {
        stream.res.write(': ping\n\n');
      } catch {
        streams.delete(stream);
      }
    }
    for (const [ip, entry] of loginLimits) if (entry.resetAt <= now()) loginLimits.delete(ip);
  }, 15_000);
  heartbeat.unref?.();

  function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? '/index.html' : pathname;
    if (!/^\/[A-Za-z0-9._/@-]*$/.test(rel) || rel.includes('..')) fail(404, 'Tidak ditemukan.');
    const file = resolve(PUBLIC_DIR, '.' + rel);
    if (!file.startsWith(PUBLIC_DIR + sep) || !existsSync(file) || !statSync(file).isFile()) {
      fail(404, 'Tidak ditemukan.');
    }
    const ext = extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.ttf' || ext === '.txt' ? 'public, max-age=86400' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    res.end(readFileSync(file));
  }

  function openStream(req, res, session) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const stream = { res, token: session.token, expiresAt: session.expiresAt };
    streams.add(stream);
    res.write(`event: state\ndata: ${JSON.stringify(store.snapshot())}\n\n`);
    req.on('close', () => streams.delete(stream));
  }

  async function handleApi(req, res, method, url, pathname) {
    const route = pathname.slice(4);
    if (method !== 'GET' && method !== 'HEAD') checkOrigin(req);

    if (route === '/session' && method === 'GET') {
      const session = currentSession(req);
      return sendJson(res, 200, {
        user: session ? { name: session.name, role: session.role } : null,
        demo,
        source: demo ? 'Simulasi' : 'ESP32',
        deviceId,
        location,
      });
    }

    if (route === '/login' && method === 'POST') {
      checkLoginRate(req.socket.remoteAddress || 'lokal');
      const body = await readJson(req);
      const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const account = accounts.get(username);
      let ok = false;
      if (account && password && password.length <= 200) {
        if (!team.has(username)) {
          ok = safeEqual(password, account.password);
        } else if (demo) {
          ok = safeEqual(password, '12345678');
        } else if (cloud?.teamDigest) {
          const version = teamVersion.get(username);
          const digest = await cloud.teamDigest(team.get(username));
          ok = !!digest && version === teamVersion.get(username) &&
            safeEqual(digest, teamDigest(username, password));
        }
      }
      if (!ok) fail(401, 'Nama pengguna atau kata sandi salah.');
      const token = randomBytes(32).toString('hex');
      sessions.set(token, {
        token,
        name: username,
        role: account.role,
        expiresAt: now() + SESSION_TTL_MS,
      });
      res.setHeader(
        'Set-Cookie',
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${isSecure(req) ? '; Secure' : ''}`,
      );
      return sendJson(res, 200, { user: { name: username, role: account.role } });
    }

    const session = currentSession(req);
    if (!session) fail(401, 'Sesi berakhir. Silakan masuk kembali.');

    if (route === '/team/issue' && method === 'POST') {
      if (session.name !== 'operator' || demo) fail(403, 'Khusus akun operator utama.');
      if (!cloud?.setTeamDigest) fail(503, 'Penyimpanan akun membutuhkan PostgreSQL.');
      const { name } = await readJson(req);
      if (!team.has(name)) fail(400, 'Akun tidak dikenal.');
      // 144 random bits, shown once. Only the digest is persisted.
      const secret = randomBytes(18).toString('base64url');
      await cloud.setTeamDigest(team.get(name), teamDigest(name, secret));
      teamVersion.set(name, (teamVersion.get(name) || 0) + 1);
      for (const [token, active] of sessions) {
        if (active.name === name) sessions.delete(token);
      }
      store.log('control', 'info', 'Sandi akun dibuat', 'Oleh operator untuk ' + name + '. Sesi lama ditutup.');
      store.markDirty();
      store.emit();
      return sendJson(res, 200, { name, secret });
    }

    if (route === '/logout' && method === 'POST') {
      sessions.delete(session.token);
      for (const stream of streams) {
        if (stream.token === session.token) {
          try {
            stream.res.end();
          } catch {
            // abaikan
          }
          streams.delete(stream);
        }
      }
      res.setHeader(
        'Set-Cookie',
        `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isSecure(req) ? '; Secure' : ''}`,
      );
      return sendJson(res, 200, { ok: true });
    }

    if (route === '/state' && method === 'GET') {
      return sendJson(res, 200, store.snapshot());
    }

    if (route === '/incidents' && method === 'GET') {
      const limitParam = Number(url.searchParams.get('limit') || 500);
      const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(500, Math.floor(limitParam))) : 500;
      const incidents = store.allIncidents().slice(0, limit);
      return sendJson(res, 200, { incidents, total: store.incidents.length });
    }

    if (route === '/samples' && method === 'GET') {
      const range = url.searchParams.get('range') || '5m';
      if (!(range in RANGES)) fail(400, 'Rentang waktu tidak dikenal.');
      return sendJson(res, 200, { range, samples: store.getSamples(range) });
    }

    if (route === '/stream' && method === 'GET') {
      return openStream(req, res, session);
    }

    if(route==='/firmware' && method==='POST'){
      if(session.role!=='operator')fail(403,'Khusus operator.');
      if(req.headers['content-type']!=='application/octet-stream')fail(415,'Gunakan paket .lpg');
      const chunks=[];let size=0;
      for await(const part of req){
        if((size+=part.length)>3145728)fail(413,'Paket terlalu besar.');
        chunks.push(part);
      }
      const bytes=Buffer.concat(chunks),build=inspect(bytes,env.OTA_PUBLIC_KEY||DEFAULT_OTA_PUBLIC_KEY);
      const pending=store.submitCommand('ota',session.name,{build});
      release={bytes,build,until:now()+300000};
      return sendJson(res,202,{build,command:pending});
    }
    if (route === '/command' && method === 'POST') {
      if (session.role !== 'operator') fail(403, 'Hanya operator yang dapat mengirim perintah.');
      const body = await readJson(req);
      if(body.cmd==='ota')fail(400,'Unggah paket bertanda tangan.');
      const pending = store.submitCommand(body.cmd, session.name,body);
      return sendJson(res, 202, { ok: true, command: pending });
    }

    if (route === '/push/key' && method === 'GET') {
      return sendJson(res, 200, {
        enabled: push.enabled,
        persistence: push.persistence,
        deviceTest: true,
        publicKey: push.publicKey,
        subscribers: push.count(),
        mine: push.countFor(session.name),
      });
    }

    if (route === '/push/subscribe' && method === 'POST') {
      const body = await readJson(req);
      if (!push.subscribe(body.subscription, session.name)) fail(400, 'Data langganan notifikasi tidak valid.');
      await push.flush();
      return sendJson(res, 201, { ok: true, persistence: push.persistence, mine: push.countFor(session.name), subscribers: push.count() });
    }

    if (route === '/push/unsubscribe' && method === 'POST') {
      const body = await readJson(req);
      if (typeof body.endpoint !== 'string') fail(400, 'Endpoint langganan tidak valid.');
      push.unsubscribe(body.endpoint, session.name);
      await push.flush();
      return sendJson(res, 200, { ok: true, mine: push.countFor(session.name), subscribers: push.count() });
    }

    if (route === '/push/test' && method === 'POST') {
      const body = req.headers['content-type']?.includes('application/json') ? await readJson(req) : {};
      if ('endpoint' in body && (typeof body.endpoint !== 'string' || !body.endpoint)) fail(400, 'Perangkat tidak valid.');
      const result = await push.test(session.name, body.endpoint);
      if (!result.total) fail(409, 'Aktifkan notifikasi di perangkat ini terlebih dahulu.');
      if (!result.sent) {
        fail(502, 'Gagal mengirim notifikasi uji. Matikan lalu aktifkan ulang notifikasi di perangkat ini.');
      }
      return sendJson(res, 200, { ok: true, sent: result.sent });
    }

    if (route === '/demo/scenario' && method === 'POST') {
      if (!demo || !simulator) fail(404, 'Rute tidak ditemukan.');
      if (session.role !== 'operator') fail(403, 'Hanya operator yang dapat mengubah simulasi.');
      const body = await readJson(req);
      if (
        (body.gas !== undefined && typeof body.gas !== 'boolean') ||
        (body.api !== undefined && typeof body.api !== 'boolean')
      ) {
        fail(400, 'Nilai skenario tidak valid.');
      }
      simulator.setScenario(body);
      return sendJson(res, 200, { ok: true, scenario: { ...simulator.scenario } });
    }

    fail(404, 'Rute tidak ditemukan.');
  }

  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', CSP);

    const method = req.method || 'GET';
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return sendJson(res, 400, { error: 'URL tidak valid.' });
    }
    const pathname = url.pathname;

    try {
      if (pathname === '/healthz' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          mode: demo ? 'demo' : 'live',
          persistence: store.cloudReady ? 'postgres' : store.filePath ? 'file' : 'memory',
          time: iso(now()),
        });
      }

      if(pathname==='/api/image' && method==='GET'){
        if(!safeEqual(req.headers['x-kunci-alat']||'',key)||demo)fail(401,'Akses ditolak.');
        if(!release||now()>=release.until||url.searchParams.get('build')!==String(release.build))fail(404,'Paket tidak tersedia.');
        res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','Content-Length':release.bytes.length});
        return res.end(release.bytes);
      }
      if (pathname === '/api/alat') {
        if (method !== 'POST') fail(405, 'Metode tidak didukung.');
        const given = req.headers['x-kunci-alat'];
        if (typeof given !== 'string' || !safeEqual(given, key)) fail(401, 'Kunci alat salah.');
        const body = await readJson(req, 4096);
        const reply = store.ingest(body);
        return sendJson(res, 200, reply);
      }

      if (pathname.startsWith('/api/')) {
        return await handleApi(req, res, method, url, pathname);
      }

      if (method !== 'GET' && method !== 'HEAD') fail(405, 'Metode tidak didukung.');
      return serveStatic(req, res, pathname);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error('Permintaan gagal:', err);
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // abaikan
        }
        return;
      }
      return sendJson(res, status, {
        error: status === 500 ? 'Terjadi kesalahan di server.' : err.message,
      });
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res);
  });

  function listen(port, host) {
    return new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, host, () => {
        server.off('error', rejectListen);
        resolveListen(server.address());
      });
    });
  }

  async function close() {
    if (tickTimer) clearInterval(tickTimer);
    clearInterval(heartbeat);
    simulator?.stop();
    for (const stream of streams) {
      try {
        stream.res.end();
      } catch {
        // abaikan
      }
    }
    streams.clear();
    store.close();
    await push.flush();
    await store.closeCloud().catch(() => {});
    if (server.listening) {
      await new Promise((resolveClose) => {
        server.close(resolveClose);
        server.closeAllConnections?.();
      });
    }
  }

  return { server, store, simulator, push, listen, close, config: { demo, location, deviceId } };
}

export async function start() {
  const demo = process.argv.includes('--demo');
  const env = { ...process.env };

  if (demo && env.RENDER === 'true') {
    console.error('Mode demo tidak dijalankan di Render.');
    process.exit(1);
  }

  let app;
  try {
    if (demo) {
      app = createApp({ env, demo: true });
    } else {
      const dataDir = resolve(HERE, '..', env.DATA_DIR || 'state');
      const cloud = createCloud(env);
      app = createApp({ env, demo: false, dataDir, cloud });
      if (cloud) {
        await app.store.loadCloud();
        await app.push.restore();
      }
    }
  } catch (err) {
    console.error('Gagal memulai LPG Guard:', err.message);
    if (!demo) console.error('Periksa backend/.env atau variabel lingkungan di Render (lihat .env.example).');
    process.exit(1);
  }

  const isRender = env.RENDER === 'true';
  const host = demo ? '127.0.0.1' : env.HOST || env.BIND || (isRender ? '0.0.0.0' : '0.0.0.0');
  const port = Number(env.PORT || (isRender ? 10000 : 8787));

  try {
    await app.listen(port, host);
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} sudah dipakai. Hentikan proses lain atau atur PORT.`);
    } else {
      console.error('Gagal membuka port:', err.message);
    }
    process.exit(1);
  }

  console.log('');
  console.log(`  LPG GUARD · ${demo ? 'DEMO LOKAL (simulasi)' : 'LIVE (ESP32)'}`);
  console.log(`  Buka      : http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`);
  if (!demo && host === '0.0.0.0') {
    for (const list of Object.values(networkInterfaces())) {
      for (const net of list || []) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`  Jaringan  : http://${net.address}:${port}  (untuk ESP32 / HP di Wi-Fi yang sama)`);
        }
      }
    }
  }
  if (demo) {
    console.log('  Operator  : operator / operator-demo');
    console.log('  Pemantau  : pemantau / pemantau-demo');
    console.log('  Mode demo hanya mendengarkan di komputer ini.');
  } else {
    console.log(`  Akun      : operator${env.LIVE_VIEWER_PASSWORD ? ' & pemantau' : ''} (sandi dari env)`);
    console.log(`  Data      : ${app.store.filePath || 'memori'}`);
  }
  console.log('  Hentikan  : Ctrl+C');
  console.log('');

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => {
      await app.close();
      process.exit(0);
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await start();
}
