import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { check, validId, iso } from './guard.js';

export function config(env, sim) {
  const get = (key) => env[(sim ? 'SIM_' : 'LIVE_') + key];
  return {
    key: get('VAPID_PUBLIC'),
    secret: get('VAPID_PRIVATE'),
    subject: get('VAPID_SUBJECT'),
    emailTo: get('EMAIL_TO'),
    emailFrom: get('EMAIL_FROM'),
    emailKey: get('RESEND_API_KEY'),
    chat: get('TELEGRAM_CHAT'),
    token: get('TELEGRAM_TOKEN'),
    broker: get('MQTT_URL'),
    ca: get('MQTT_CA'),
    user: get('MQTT_USER'),
    password: get('MQTT_PASSWORD'),
  };
}
export async function mqttBridge(g, c) {
  check(
    !g.sim && c.user && c.password && c.ca && /^mqtts:\/\/[\w.-]+(:\d+)?$/.test(c.broker),
    500,
    'Konfigurasi MQTT/TLS belum lengkap',
  );
  const { connect } = await import('mqtt');
  const ca = readFileSync(c.ca),
    root = 'lpg/v1/' + g.device + '/';
  let client,
    closed = false,
    delay = 1000;
  // Every transport attempt gets a new in-memory store. Never replay old commands.
  function start() {
    if (closed) return;
    const socket = connect(c.broker, {
      username: c.user,
      password: c.password,
      ca,
      rejectUnauthorized: true,
      clientId: 'guard-api-' + randomUUID().slice(0, 8),
      clean: true,
      reconnectPeriod: 0,
      queueQoSZero: false,
      connectTimeout: 8000,
    });
    client = socket;
    socket.on('connect', () => {
      if (closed || socket !== client) return;
      socket.subscribe(
        {
          [root + 'telemetry']: { qos: 0 },
          [root + 'presence']: { qos: 1 },
          [root + 'events']: { qos: 1 },
          [root + 'command-result']: { qos: 1 },
        },
        (err, grants) => {
          if (closed || socket !== client) return;
          if (err || grants.some((x) => x.qos === 128)) {
            socket.end(true);
            return;
          }
          g.pathReady = true;
          delay = 1000;
        },
      );
    });
    socket.on('message', (topic, body, packet) => {
      if (closed || socket !== client) return;
      if (body.length > 8192 || !topic.startsWith(root)) return;
      const kind = topic.slice(root.length);
      if (packet.retain && kind !== 'presence') return;
      try {
        const p = JSON.parse(body.toString());
        if (kind === 'presence') g.presence(p);
        if (kind === 'telemetry') g.ingest(p);
        if (kind === 'command-result') g.result(p);
        if (kind === 'events') {
          const receipt = g.receiveEvent(p);
          if (socket.connected)
            socket.publish(root + 'event-receipt', JSON.stringify(receipt), { qos: 1, retain: false });
        }
      } catch {
        console.warn('Pesan MQTT tidak dapat diproses:', kind);
      }
    });
    socket.on('error', () => console.warn('Koneksi MQTT gagal'));
    socket.once('close', () => {
      if (closed || socket !== client) return;
      g.pathReady = false;
      g.disconnect();
      setTimeout(start, delay).unref();
      delay = Math.min(delay * 2, 30000);
    });
  }
  g.send = (wire) => {
    check(client?.connected && g.pathReady && Date.parse(wire.expiresAt) > g.now(), 503);
    client.publish(root + 'commands', JSON.stringify(wire), { qos: 1, retain: false });
  };
  start();
  return async () => {
    closed = true;
    g.pathReady = false;
    if (client && !client.disconnected) await client.endAsync(true);
  };
}

export function subscribe(g, name, body) {
  const { endpoint, keys } = body;
  check(typeof endpoint === 'string' && endpoint.length < 2048 && /^https:\/\//.test(endpoint));
  const u = new URL(endpoint);
  check(
    !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([\w-]+\.)?push\.apple\.com|([\w-]+\.)?notify\.windows\.com)$/.test(
        u.hostname,
      ),
  );
  check(
    typeof keys?.p256dh === 'string' &&
      typeof keys?.auth === 'string' &&
      Buffer.from(keys.p256dh, 'base64url').length === 65 &&
      Buffer.from(keys.auth, 'base64url').length === 16,
  );
  const old = g.one('SELECT id,name FROM subscriptions WHERE endpoint=?', endpoint);
  check(!old || old.name === name, 409, 'Langganan terikat akun lain');
  const id = old?.id || randomUUID();
  g.run(
    'INSERT OR REPLACE INTO subscriptions VALUES(?,?,?,?)',
    id,
    name,
    endpoint,
    JSON.stringify({ endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } }),
  );
  return { id };
}
export function owned(g, name, id) {
  check(
    validId(id) && g.one('SELECT 1 FROM subscriptions WHERE id=? AND name=?', id, name),
    404,
    'Langganan tidak ditemukan',
  );
}
export function pushStatus(g, name, c) {
  const subscriptions = g.all('SELECT id FROM subscriptions WHERE name=?', name).map(({ id }) => {
    const last = g.one('SELECT status,at FROM queue WHERE target=? ORDER BY rowid DESC LIMIT 1', id);
    return { id, status: last?.status || 'IDLE', at: last ? iso(last.at) : null };
  });
  const latest = (target) => {
    const row = g.one('SELECT status,at FROM queue WHERE target=? ORDER BY rowid DESC LIMIT 1', target);
    return row ? { status: row.status, at: iso(row.at) } : null;
  };
  return {
    publicKey: c.key || null, telegram: g.telegram, email: g.email, subscriptions,
    emailLast: latest('email'), telegramLast: latest('telegram'),
  };
}
export async function sender(g, c, sendHttp = fetch) {
  let push;
  if (c.key || c.secret) {
    check(c.key && c.secret && c.subject, 500, 'VAPID belum lengkap');
    push = (await import('web-push')).default;
    push.setVapidDetails(c.subject, c.key, c.secret);
  }
  return async (row, payload, ttl) => {
    if (row.target === 'email') {
      check(g.email && c.emailKey && c.emailFrom && c.emailTo, 503);
      const res = await sendHttp('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + c.emailKey,
          'idempotency-key': 'guard-' + row.id,
        },
        body: JSON.stringify({
          from: c.emailFrom, to: [c.emailTo], subject: payload.title,
          text: payload.body + '\n\nLihat detail di ' + c.origin + payload.url,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw { statusCode: res.status };
      if (!(await res.json()).id) throw new Error('Email belum terkonfirmasi');
    } else if (row.target === 'telegram') {
      check(c.chat && c.token, 503);
      const res = await sendHttp('https://api.telegram.org/bot' + c.token + '/sendMessage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: c.chat,
          text: payload.title + '\n' + payload.body + '\n' + c.origin + payload.url,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok || !(await res.json()).ok) throw { statusCode: res.status };
    } else {
      const sub = g.one('SELECT data FROM subscriptions WHERE id=?', row.target);
      if (!sub) throw { statusCode: 410 };
      if (!push) throw { statusCode: 503 };
      await push.sendNotification(JSON.parse(sub.data), JSON.stringify(payload), {
        TTL: ttl,
        urgency: 'high',
        timeout: 8000,
      });
    }
  };
}
export async function deliver(g, send) {
  const now = g.now();
  g.run("UPDATE queue SET status='EXPIRED' WHERE status='QUEUED' AND at<=?", now - 120000);
  for (const row of g.all(
    "SELECT * FROM queue WHERE status='QUEUED' AND next<=? ORDER BY at LIMIT 8",
    now,
  )) {
    let status = 'ACCEPTED';
    const ttl = Math.floor((row.at + 120000 - g.now()) / 1000);
    try {
      if (ttl <= 0) status = 'EXPIRED';
      else await send(row, JSON.parse(row.data), ttl);
    } catch (e) {
      const gone = [404, 410].includes(e.statusCode);
      if (gone) g.run('DELETE FROM subscriptions WHERE id=?', row.target);
      const temporary = !e.statusCode || e.statusCode === 429 || e.statusCode >= 500;
      status = temporary && row.tries < 3 ? 'QUEUED' : 'FAILED';
    }
    g.run(
      'UPDATE queue SET status=?,tries=tries+1,next=? WHERE id=?',
      status,
      g.now() + 5000 * 2 ** row.tries,
      row.id,
    );
  }
}
