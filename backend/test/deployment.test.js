import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../src/server.js';

const origin = 'https://guard.example.invalid';
const normal = { gas: 915, naik: 15, margin: 150, api: 3900, batasApi: 1500,
  adaGas: false, adaApi: false, alarmGas: false, alarmApi: false, valveTutup: false,
  pemanasan: false, ack: 0, berhasil: true };
const flame = { ...normal, api: 500, adaApi: true, alarmApi: true, valveTutup: true };
const monitor = { ...normal, monitorOnly: true, benchBuzzer: false, benchRelay: false,
  valveTutup: true, berhasil: false, naik: 0, margin: 0, batasApi: 0 };

test('Deploy: login, authenticated monitor, alarm snapshot, and notification delivery', async (t) => {
  const password = randomUUID(), key = randomUUID();
  const port = 42000 + Math.floor(Math.random() * 2000);
  const sent = [];
  const app = await createApp({
    env: { MODE: 'live', RENDER: 'true', ORIGIN: origin, PORT: String(port),
      KUNCI_ALAT: key, PASSWORD_ADMIN: password, LIVE_TELEGRAM_TOKEN: 'local-test-token',
      LIVE_TELEGRAM_CHAT: 'local-test-chat', LIVE_RESEND_API_KEY: 'local-test-key',
      LIVE_EMAIL_FROM: 'sender@example.invalid', LIVE_EMAIL_TO: 'recipient@example.invalid' },
    sendHttp: async (url, options) => {
      const endpoint = new URL(url).hostname;
      sent.push({ endpoint, body: JSON.parse(options.body) });
      return new Response(JSON.stringify(endpoint === 'api.resend.com' ? { id: 'mock-id' } : { ok: true }), { status: 200 });
    },
  });
  t.after(() => app.close());
  await app.listen();
  const request = (path, { method = 'GET', payload, headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method,
      headers: { Host: 'guard.example.invalid', 'X-Forwarded-Proto': 'https', Origin: origin,
        ...(payload ? { 'Content-Type': 'application/json' } : {}), ...headers } }, res => {
      let text = '';
      res.on('data', part => text += part);
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(payload ? JSON.stringify(payload) : undefined);
  });
  const health = await request('/healthz');
  assert.deepEqual(JSON.parse(health.text), { ok: true, benchMonitor: 1, benchDetector: 1 });
  const pre = await request('/api/v1/session');
  const login = await request('/api/v1/session', { method: 'POST', payload: { name:'operator', password },
    headers: { Cookie: pre.headers['set-cookie'][0].split(';')[0], 'X-CSRF-Token': JSON.parse(pre.text).csrf } });
  assert.equal(login.status, 200);
  const auth = { Cookie: login.headers['set-cookie'][0].split(';')[0] };
  const post = (payload, deviceKey = key) => request('/api/alat', { method: 'POST', payload,
    headers: { 'X-Kunci-Alat': deviceKey } });
  const snapshot = async () => {
    const res = await request('/api/v1/devices/esp32-01/snapshot', { headers: auth });
    assert.equal(res.status, 200);
    return JSON.parse(res.text);
  };
  assert.equal((await post(normal, 'wrong')).status, 401);
  assert.equal((await post(monitor)).text, '0');
  let data = await snapshot();
  assert.equal(data.online, true);
  assert.equal(data.telemetry.flame.detected, null);
  assert.equal(data.telemetry.capabilities.valve, false);
  assert.equal(data.incident, null);
  assert.equal((await post(normal)).status, 200);
  assert.equal((await post(flame)).status, 200);
  data = await snapshot();
  assert.deepEqual(data.incident.causes, ['flame']);
  assert.equal(data.telemetry.flame.detected, true);
  assert.equal(data.alerts.length, 1);
  assert.equal((await post(flame)).status, 200);
  assert.equal((await snapshot()).alerts.length, 1);
  for (let i = 0; i < 30 && sent.length < 2; i++) await delay(100);
  assert.equal(sent.length, 2);
  assert.equal(sent.filter(x => x.endpoint === 'api.telegram.org').length, 1);
  assert.equal(sent.filter(x => x.endpoint === 'api.resend.com').length, 1);
  assert.ok(sent.every(x => JSON.stringify(x.body).includes('Api terdeteksi')));
  const status = JSON.parse((await request('/api/v1/push/subscriptions', { headers: auth })).text);
  assert.equal(status.telegramLast.status, 'ACCEPTED');
  assert.equal(status.emailLast.status, 'ACCEPTED');
  assert.equal((await post(monitor)).status, 409);
  assert.deepEqual((await snapshot()).incident.causes, ['flame']);
});
