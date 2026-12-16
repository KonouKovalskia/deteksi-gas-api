import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Guard } from '../src/guard.js';
import { httpBridge } from '../src/esp32.js';
import { autoBackup, restore } from '../src/backup.js';
import { createApp } from '../src/server.js';

const key = 'kunci-uji-0123456789';
const normal = { gas: 915, naik: 15, margin: 150, api: 3900, batasApi: 1500, adaGas: false, adaApi: false,
  alarmGas: false, alarmApi: false, valveTutup: false, pemanasan: false, ack: 0, berhasil: true };
const leak = { ...normal, gas: 1300, naik: 400, adaGas: true, alarmGas: true, valveTutup: true };

function lab(t, file) {
  let n = Date.now();
  const g = new Guard({ sim: false, file, now: () => n });
  const { post } = httpBridge(g, key);
  t.after(() => g.db.isOpen && g.db.close());
  const step = (p) => { n += 2000; g.tick(); return post(key, p); };
  const command = (type) => g.submit({ type, requestId: randomUUID() }, 'operator');
  return { g, post, step, command, wait: (ms) => { n += ms; g.tick(); } };
}
test('ESP32 HTTP: kunci salah dan data cacat ditolak', (t) => {
  const { g, post, step } = lab(t);
  assert.throws(() => post('salah', normal), { status: 401 });
  assert.throws(() => step({ ...normal, gas: 5000 }), { status: 400 });
  assert.throws(() => step({ ...normal, adaGas: true }), { status: 400 });
  assert.throws(() => step({}), { status: 400 });
  assert.equal(g.last, null);
});
test('ESP32 HTTP: gas, eskalasi api, reset ditolak lalu pulih', (t) => {
  const { g, step, command } = lab(t);
  assert.equal(step(normal), '0');
  assert.equal(g.snapshot().online, true);
  assert.equal(g.last.gas.thresholdAdc, 1050);
  step(leak);
  const id = g.active.incidentId;
  step({ ...leak, adaApi: true, alarmApi: true, api: 500 });
  assert.equal(g.active.incidentId, id);
  assert.deepEqual(g.active.causes, ['gas', 'flame']);
  assert.throws(() => command('ALARM_RESET'), /masih terdeteksi/);
  const safe = { ...normal, alarmGas: true, alarmApi: true, valveTutup: true };
  step(safe);
  command('ALARM_RESET');
  const [number, name] = step(safe).split(' ');
  assert.equal(name, 'reset');
  step({ ...normal, ack: Number(number) });
  assert.equal(g.latest.status, 'APPLIED');
  assert.equal(g.active, null);
  assert.ok(g.incident(id).recoveredAt);
});
test('ESP32 HTTP: tutup, buka, penolakan alat, dan perintah kedaluwarsa', (t) => {
  const { g, step, command, wait } = lab(t);
  step(normal);
  assert.throws(() => command('ALARM_RESET'));
  assert.throws(() => command('RELAY_TEST'));
  command('VALVE_CLOSE');
  let [number, name] = step(normal).split(' ');
  assert.equal(name, 'tutup');
  step({ ...normal, valveTutup: true, ack: Number(number) });
  assert.equal(g.latest.status, 'APPLIED');
  assert.equal(g.last.outputs.relayEnergized, false);
  assert.equal(g.active, null);
  command('ALARM_RESET');
  [number] = step({ ...normal, valveTutup: true }).split(' ');
  step({ ...leak, ack: Number(number), berhasil: false });
  assert.equal(g.latest.status, 'REJECTED');
  step(normal);
  command('VALVE_CLOSE');
  wait(7001);
  assert.equal(g.latest.status, 'TIMED_OUT');
  assert.equal(step(normal), '0');
});
test('ESP32 HTTP: pemanasan ulang dianggap boot baru, putus lalu online', (t) => {
  const { g, step, wait } = lab(t);
  step(normal);
  const boot = g.last.bootId;
  step({ ...normal, pemanasan: true, naik: 0 });
  assert.notEqual(g.last.bootId, boot);
  assert.equal(g.last.gas.detected, null);
  wait(16000);
  assert.equal(g.online, false);
  step(normal);
  assert.equal(g.online, true);
});
test('Cadangan memulihkan insiden tanpa menimpa berkas lokal', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'uji-'));
  let row = null;
  const pool = { query: async (sql, args) => {
    if (sql.startsWith('INSERT')) row = args[0];
    return { rows: row ? [{ isi: row }] : [] };
  } };
  const file = join(dir, 'a.sqlite'), copy = join(dir, 'b.sqlite');
  assert.equal(await restore(pool, copy), false);
  const { g, step } = lab(t, file);
  step(normal);
  step(leak);
  await autoBackup(g, pool, file)();
  assert.equal(await restore(pool, copy), true);
  assert.ok(existsSync(copy));
  assert.equal(await restore(pool, copy), false);
  const back = new Guard({ sim: false, file: copy });
  t.after(() => back.db.close());
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(back.active.incidentId, g.active.incidentId);
  assert.equal(back.events().items.length, g.events().items.length);
  httpBridge(back, key).post(key, leak);
  assert.equal(back.active.incidentId, g.active.incidentId);
});
test('Server live memakai kunci alat tanpa broker dan tanpa akun pemantau', async (t) => {
  const port = 39000 + Math.floor(Math.random() * 1000);
  const env = { RENDER: 'true', MODE: 'live', ORIGIN: 'https://guard.example.invalid', PORT: String(port),
    KUNCI_ALAT: key, LIVE_OPERATOR_PASSWORD: randomUUID() };
  await assert.rejects(createApp({ env: { ...env, LIVE_OPERATOR_PASSWORD: 'pendek' } }));
  const app = await createApp({ env });
  t.after(() => app.close());
  await app.listen();
  const http = await import('node:http');
  const send = (secret, payload = normal) => new Promise((ok, fail) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/alat', method: 'POST', headers: {
      Host: 'guard.example.invalid', 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json',
      'X-Kunci-Alat': secret } }, (res) => { res.resume(); ok(res.statusCode); });
    req.on('error', fail).end(JSON.stringify(payload));
  });
  const health = await new Promise((ok, fail) => {
    http.get({ host: '127.0.0.1', port, path: '/healthz' }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', part => body += part);
      res.on('end', () => ok(JSON.parse(body)));
    }).on('error', fail);
  });
  assert.deepEqual(health, { ok: true, benchMonitor: 1, benchDetector: 1 });
  assert.equal(await send('salah', {}), 401);
  assert.equal(await send(key, {}), 400);
  assert.equal(app.g.last, null);
  assert.equal(await send(key), 200);
  assert.equal(app.g.online, true);
  assert.equal(app.g.one("SELECT count(*) n FROM accounts WHERE name='pemantau'").n, 0);
});
test('USB browser: data diteruskan, perintah kembali, dan sambungan ditutup', async () => {
  const script = readFileSync(new URL('../../dashboard/web/bridge.js', import.meta.url), 'utf8');
  for (const role of ['pemantau', 'operator']) {
    const sent = [], posted = [];
    let closed = 0, opened = 0, wake;
    const queue = ['boot\nLPG1 DA', 'TA ' + JSON.stringify(normal) + '\r\n'];
    const next = () => queue.length ? Promise.resolve({ value: Buffer.from(queue.shift()) })
      : new Promise((ok) => { wake = ok; });
    const port = {
      open: async () => { opened++; }, close: async () => { closed++; },
      readable: { getReader: () => ({ read: next, releaseLock() {}, cancel: async () => wake?.({ done: true }) }) },
      writable: { getWriter: () => ({ write: async (x) => { sent.push(Buffer.from(x).toString().trim()); }, releaseLock() {} }) },
    };
    const context = { window: {}, navigator: { serial: { requestPort: async () => port } }, isSecureContext: true,
      TextEncoder, TextDecoder, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval,
      fetch: async (path, options) => {
        posted.push([path, JSON.parse(options.body)]);
        return { ok: true, json: async () => ({ reply: '77 tutup' }) };
      } };
    runInNewContext(script + '\nguardSession = ' + JSON.stringify({ name: role, role, source: 'ESP32', deviceId: 'esp32-01' }), context);
    const call = async (action) => JSON.parse(await context.window.guardCall('#usb', action, '{}'));
    const started = await call('start');
    if (role === 'pemantau') {
      assert.ok(started.error);
      assert.equal(opened, 0);
      continue;
    }
    assert.equal(started.mode, 'usb');
    await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(posted[0][0], '/api/v1/devices/esp32-01/usb');
    assert.deepEqual(posted[0][1], normal);
    assert.ok(sent.includes('LPG1 CMD 77 tutup'));
    assert.equal((await call('stop')).active, false);
    assert.equal(closed, 1);
  }
});

test('Mode monitor: ADC asli, status belum dikalibrasi, semua kontrol jarak jauh ditolak', (t) => {
  const { g, step, command } = lab(t);
  const monitor = { ...normal, monitorOnly: true, benchBuzzer: false, benchRelay: false,
    valveTutup: true, berhasil: false, naik: 0, margin: 0, batasApi: 0 };
  assert.equal(step(monitor), '0');
  assert.equal(g.online, true);
  assert.equal(g.last.gas.rawAdc, monitor.gas);
  assert.equal(g.last.flame.rawAdc, monitor.api);
  assert.equal(g.last.gas.health, 'unknown');
  assert.equal(g.last.flame.health, 'unknown');
  assert.equal(g.last.gas.detected, null);
  assert.equal(g.last.flame.thresholdAdc, null);
  assert.equal(g.last.outputs.valvePosition, 'unknown');
  assert.equal(g.last.capabilities.valve, false);
  for (const cmd of ['VALVE_CLOSE', 'ALARM_RESET', 'RELAY_TEST', 'BUZZER_TEST', 'OUTPUT_STOP'])
    assert.throws(() => command(cmd), /Kapabilitas belum diverifikasi/);
  assert.equal(step({ ...monitor, pemanasan: true }), '0');
  assert.equal(g.last.gas.health, 'warming');
  assert.throws(() => step({ ...monitor, adaGas: true, alarmGas: true }), { status: 400 });
});
test('Mode monitor tidak menghapus insiden sebelumnya', (t) => {
  const { g, step } = lab(t);
  step(leak);
  const id = g.active.incidentId;
  assert.throws(() => step({ ...normal, monitorOnly: true, benchBuzzer: false, benchRelay: false }), { status: 409 });
  assert.equal(g.active.incidentId, id);
});
