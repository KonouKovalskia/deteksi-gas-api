import test from 'node:test';
import assert from 'node:assert/strict';
import { Guard } from '../src/guard.js';
import { httpBridge } from '../src/esp32.js';
import { deliver, sender } from '../src/channels.js';

const key = 'test-key-detector-0123456789';
const normal = {
  detectorV1: true, gas: 915, api: 3900, naik: 15, margin: 150, batasApi: 1500,
  adaGas: false, adaApi: false, alarmGas: false, alarmApi: false, valveTutup: true,
  pemanasan: false, ack: -1, berhasil: false, gasHealth: 'ready', flameHealth: 'ready',
  storageFault: false, localReset: false, buzzerOn: false,
};
const gas = { ...normal, gas: 1300, naik: 400, adaGas: true, alarmGas: true, buzzerOn: true };
const fire = { ...normal, api: 700, adaApi: true, alarmApi: true, buzzerOn: true };
const both = { ...gas, api: 700, adaApi: true, alarmApi: true };
const queued = g => g.all('SELECT data FROM queue').map(x => JSON.parse(x.data));
function lab(t) {
  let now = Date.now();
  const g = new Guard({ sim: false, now: () => now, telegram: true });
  const bridge = httpBridge(g, key);
  t.after(() => g.db.close());
  const post = frame => { now += 2000; return bridge.post(key, frame); };
  const advance = ms => { now += ms; g.tick(); };
  return { g, post, advance, bridge };
}

test('Detector: gas then fire escalates once; local reset only; valve inaccessible', t => {
  const { g, post } = lab(t);
  assert.equal(post(normal), '0');
  assert.equal(g.last.capabilities.valve, false);
  assert.equal(g.last.outputs.relayEnergized, false);
  assert.equal(g.last.outputs.valvePosition, 'unknown');
  post(gas);
  const id = g.active.incidentId;
  assert.deepEqual(g.active.causes, ['gas']);
  assert.match(queued(g)[0].title, /kebocoran gas/);
  post(gas);
  assert.equal(queued(g).length, 1);
  post(both);
  assert.equal(g.active.incidentId, id);
  assert.deepEqual(g.active.causes, ['gas', 'flame']);
  assert.match(queued(g)[1].title, /gas dan api/);
  post(normal); // reboot or lost state cannot implicitly reset the server
  assert.equal(g.active.incidentId, id);
  assert.equal(g.active.activeTriggers.length, 0);
  assert.throws(() => post({ ...gas, localReset: true }), { status: 400 });
  assert.throws(() => post({ ...normal, localReset: true, flameHealth: 'fault' }), { status: 400 });
  post({ ...normal, localReset: true });
  assert.equal(g.active, null);
  assert.ok(g.incident(id).recoveredAt);
});

test('Detector: standalone flame, simultaneous alarms, faults, offline and delivery', async t => {
  const { g, post, advance } = lab(t);
  post({ ...normal, gasHealth: 'warming', pemanasan: true, flameHealth: 'unknown' });
  assert.equal(g.last.gas.detected, null);
  assert.equal(g.last.flame.detected, null);
  post({ ...normal, flameHealth: 'fault', api: 4095 });
  assert.equal(g.last.flame.detected, null);
  assert.match(queued(g).at(-1).title, /Gangguan sensor api/);
  post({ ...normal, flameHealth: 'fault', api: 4095 });
  assert.equal(queued(g).length, 1);
  post(fire);
  assert.deepEqual(g.active.causes, ['flame']);
  assert.match(queued(g).at(-1).title, /Api terdeteksi/);
  advance(16000);
  assert.equal(g.online, false);
  assert.match(queued(g).at(-1).title, /ESP32 terputus/);
  advance(16000);
  assert.equal(queued(g).length, 3);
  post({ ...normal, localReset: true });
  post(both);
  assert.deepEqual(g.active.causes, ['gas', 'flame']);
  assert.match(queued(g).at(-1).title, /gas dan api/);
  const messages = [];
  const send = await sender(g, { chat:'mock-chat', token:'mock-token', origin:'https://example.invalid' },
    async (url, init) => { messages.push(JSON.parse(init.body).text); return new Response('{"ok":true}', {status:200}); });
  await deliver(g, send);
  assert.equal(messages.length, 4);
  assert.ok(messages.some(s => s.includes('kebocoran gas dan api')));
  assert.ok(messages.some(s => s.includes('Gangguan sensor api')));
});

test('Detector rejects legacy acknowledgement, inconsistent flags, controls and invalid reset', t => {
  const { g, post } = lab(t);
  for (const invalid of [
    {...normal, ack:0}, {...normal, monitorOnly:true}, {...normal, valveTutup:false},
    {...normal, gasHealth:'bad'}, {...gas, gasHealth:'unknown'}, {...normal, buzzerOn:true},
    {...normal, storageFault:true, localReset:true},
  ]) assert.throws(() => post(invalid), {status:400});
  assert.equal(g.last,null);
  post(normal);
  assert.match(g.snapshot().controls.ALARM_RESET, /Kapabilitas belum diverifikasi/);
  assert.match(g.snapshot().controls.VALVE_CLOSE, /Kapabilitas belum diverifikasi/);
});

test('Detector traces show valid samples only and preserve channel gaps', t => {
  const { g, post } = lab(t);
  post(normal);
  post({ ...normal, gasHealth: 'unknown', flameHealth: 'fault', api: 4095 });
  const traces = g.snapshot().traces;
  assert.equal(traces.length, 2);
  assert.deepEqual(traces[0].slice(1), [normal.gas, normal.api, true, true]);
  assert.deepEqual(traces[1].slice(1), [null, null, true, true]);
});
