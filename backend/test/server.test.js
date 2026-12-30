import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';

const ENV = {
  KUNCI_ALAT: 'kunci-uji-rahasia-123456',
  LIVE_OPERATOR_PASSWORD: 'operator-uji-123',
  LIVE_VIEWER_PASSWORD: 'pemantau-uji-123',
  LOCATION: 'Meja Uji',
};

function baseFrame(overrides = {}) {
  const merged = {
    fw: '2.0.0',
    id: 'esp32-01',
    gas: 905,
    gasBaseline: 900,
    gasDelta: 5,
    gasMargin: 150,
    gasEnabled: true,
    api: 4095,
    flameThreshold: 1500,
    flameEnabled: false,
    warmup: false,
    warmupLeft: 0,
    adaGas: false,
    adaApi: false,
    bahaya: false,
    buzzerMuted: false,
    buzzerNyala: false,
    valveTutup: false,
    valveManual: false,
    uptime: 10,
    rssi: -50,
    ip: '192.168.1.10',
    ssid: 'RumahNet',
    cmdId: 0,
    cmdOk: true,
    ...overrides,
  };
  if (!('bahaya' in overrides)) merged.bahaya = merged.adaGas || merged.adaApi;
  if (!('buzzerNyala' in overrides)) merged.buzzerNyala = merged.bahaya && !merged.buzzerMuted;
  return merged;
}

function dangerFrame(overrides = {}) {
  return baseFrame({
    gas: 1500,
    gasDelta: 600,
    adaGas: true,
    bahaya: true,
    valveTutup: true,
    buzzerNyala: true,
    ...overrides,
  });
}

async function startApp(options = {}) {
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const env = options.demo ? {} : { ...ENV, ...(options.env || {}) };
  const app = createApp({
    env,
    demo: Boolean(options.demo),
    dataDir: options.dataDir ?? null,
    now,
    autoTick: false,
    autoSim: false,
    cloud: options.cloud ?? null,
    onlineMs: options.onlineMs ?? 8000,
    commandTtlMs: options.commandTtlMs ?? 8000,
  });
  const addr = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}`;
  return {
    app,
    base,
    advance(ms) {
      clock += ms;
    },
  };
}

async function login(base, username, password) {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `login ${username} harus berhasil`);
  return res.headers.get('set-cookie').split(';')[0];
}

async function postFrame(base, body, key = ENV.KUNCI_ALAT) {
  return fetch(`${base}/api/alat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Kunci-Alat': key },
    body: JSON.stringify(body),
  });
}

async function getState(base, cookie) {
  const res = await fetch(`${base}/api/state`, { headers: { cookie } });
  assert.equal(res.status, 200);
  return res.json();
}

async function command(base, cookie, cmd) {
  return fetch(`${base}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ cmd }),
  });
}

test('healthz, halaman statis, dan autentikasi dasar', async () => {
  const ctx = await startApp();
  try {
    const health = await fetch(`${ctx.base}/healthz`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.mode, 'live');

    const page = await fetch(`${ctx.base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /LPG Guard/);

    const css = await fetch(`${ctx.base}/styles.css`);
    assert.equal(css.status, 200);

    const unauth = await fetch(`${ctx.base}/api/state`);
    assert.equal(unauth.status, 401);

    const wrong = await fetch(`${ctx.base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password: 'salah-sekali' }),
    });
    assert.equal(wrong.status, 401);

    const operator = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const viewer = await login(ctx.base, 'pemantau', ENV.LIVE_VIEWER_PASSWORD);

    const state = await getState(ctx.base, operator);
    assert.equal(state.device.location, 'Meja Uji');
    assert.equal(state.telemetry, null);
    assert.equal(state.device.online, false);

    const viewerState = await getState(ctx.base, viewer);
    assert.equal(viewerState.device.source, undefined);
    assert.equal(viewerState.source, 'ESP32');

    const denied = await command(ctx.base, viewer, 'mute');
    assert.equal(denied.status, 403);

    const session = await (await fetch(`${ctx.base}/api/session`, { headers: { cookie: operator } })).json();
    assert.deepEqual(session.user, { name: 'operator', role: 'operator' });
    assert.equal(session.demo, false);

    const logout = await fetch(`${ctx.base}/api/logout`, { method: 'POST', headers: { cookie: operator } });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${ctx.base}/api/state`, { headers: { cookie: operator } });
    assert.equal(afterLogout.status, 401);
  } finally {
    await ctx.app.close();
  }
});

test('rahasia tidak pernah ikut terkirim ke dashboard', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const session = await (await fetch(`${ctx.base}/api/session`, { headers: { cookie } })).text();
    const state = await (await fetch(`${ctx.base}/api/state`, { headers: { cookie } })).text();
    const health = await (await fetch(`${ctx.base}/healthz`)).text();
    for (const text of [session, state, health]) {
      assert.ok(!text.includes(ENV.KUNCI_ALAT));
      assert.ok(!text.includes(ENV.LIVE_OPERATOR_PASSWORD));
      assert.ok(!text.includes(ENV.LIVE_VIEWER_PASSWORD));
    }
  } finally {
    await ctx.app.close();
  }
});

test('autentikasi alat dan validasi frame', async () => {
  const ctx = await startApp();
  try {
    const wrongKey = await postFrame(ctx.base, baseFrame(), 'kunci-yang-salah-123456');
    assert.equal(wrongKey.status, 401);

    const ok = await postFrame(ctx.base, baseFrame());
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { cmd: null, id: 0 });

    const badRange = await postFrame(ctx.base, baseFrame({ gas: 9999 }));
    assert.equal(badRange.status, 400);

    const inconsistent = await postFrame(ctx.base, baseFrame({ adaGas: true, bahaya: false }));
    assert.equal(inconsistent.status, 400);

    const wrongDevice = await postFrame(ctx.base, baseFrame({ id: 'esp32-lain' }));
    assert.equal(wrongDevice.status, 400);

    const disabledSensors = await postFrame(
      ctx.base,
      baseFrame({ gasEnabled: false, gas: 0, gasDelta: 0, gasBaseline: 0, flameEnabled: false, api: 0 }),
    );
    assert.equal(disabledSensors.status, 200);

    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const state = await getState(ctx.base, cookie);
    assert.equal(state.device.online, true);
    assert.equal(state.telemetry.flameEnabled, false);
    assert.equal(state.telemetry.bahaya, false);
    assert.equal(state.events[0].title, 'Perangkat terhubung');
  } finally {
    await ctx.app.close();
  }
});

test('kompatibilitas firmware lama: flameEnabled=false tidak memicu alarm walau ADC rendah', async () => {
  const ctx = await startApp();
  try {
    const res = await postFrame(ctx.base, baseFrame({ flameEnabled: false, api: 0, adaApi: false, bahaya: false }));
    assert.equal(res.status, 200);
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.bahaya, false);
    assert.equal(state.telemetry.adaApi, false);
    assert.equal(state.telemetry.buzzerNyala, false);
  } finally {
    await ctx.app.close();
  }
});

test('alur utama: gas bahaya, matikan buzzer, lalu pulih otomatis tanpa reset', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    assert.equal((await postFrame(ctx.base, baseFrame())).status, 200);

    // Gas terdeteksi -> bahaya, buzzer bunyi, katup menutup.
    ctx.advance(2000);
    assert.equal((await postFrame(ctx.base, dangerFrame({ uptime: 12 }))).status, 200);
    let state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.bahaya, true);
    assert.equal(state.telemetry.valveTutup, true);
    assert.ok(state.events.some((e) => e.title === 'Gas terdeteksi' && e.level === 'danger'));
    assert.ok(state.events.some((e) => e.title === 'Perintah tutup otomatis'));

    // Operator menekan Matikan Buzzer.
    const muteRes = await command(ctx.base, cookie, 'mute');
    assert.equal(muteRes.status, 202);
    const muteBody = await muteRes.json();
    assert.equal(muteBody.command.cmd, 'mute');
    const commandId = muteBody.command.id;
    assert.ok(Number.isInteger(commandId) && commandId > 0);

    // Perangkat mengambil perintah lewat balasan POST berikutnya.
    ctx.advance(2000);
    const poll = await postFrame(ctx.base, dangerFrame({ uptime: 14 }));
    assert.equal(poll.status, 200);
    const reply = await poll.json();
    assert.equal(reply.cmd, 'mute');
    assert.equal(reply.id, commandId);

    // Perangkat mengeksekusi perintah dan melapor ack + status buzzer mati.
    ctx.advance(200);
    const acked = await postFrame(
      ctx.base,
      dangerFrame({
        uptime: 14,
        buzzerMuted: true,
        buzzerNyala: false,
        cmdId: commandId,
        cmdOk: true,
      }),
    );
    assert.equal(acked.status, 200);
    assert.deepEqual(await acked.json(), { cmd: null, id: 0 });

    state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.bahaya, true);
    assert.equal(state.telemetry.buzzerMuted, true);
    assert.equal(state.telemetry.buzzerNyala, false);
    assert.equal(state.telemetry.valveTutup, true);
    assert.equal(state.command.pending, null);
    assert.equal(state.command.last.ok, true);
    const mutedEvent = state.events.find((e) => e.title === 'Buzzer dimatikan');
    assert.ok(mutedEvent);
    assert.match(mutedEvent.detail, /oleh operator/i);
    assert.match(mutedEvent.detail, /dashboard/i);

    // Gas hilang -> firmware otomatis mematikan alarm, unmute, dan membuka katup.
    ctx.advance(3000);
    assert.equal((await postFrame(ctx.base, baseFrame({ uptime: 17, cmdId: commandId, cmdOk: true }))).status, 200);
    state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.bahaya, false);
    assert.equal(state.telemetry.buzzerMuted, false);
    assert.equal(state.telemetry.valveTutup, false);
    assert.equal(state.telemetry.buzzerNyala, false);
    assert.ok(state.events.some((e) => e.title === 'Kondisi aman kembali' && e.level === 'ok'));
    assert.ok(state.events.some((e) => e.title === 'Perintah buka tanpa konfirmasi operator'));
    assert.ok(!state.events.some((e) => e.title.toLowerCase().includes('reset')));

    // Kejadian baru => buzzer kembali siap dan berbunyi lagi (tidak terkunci).
    ctx.advance(3000);
    assert.equal((await postFrame(ctx.base, dangerFrame({ uptime: 20, cmdId: commandId, cmdOk: true }))).status, 200);
    state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.bahaya, true);
    assert.equal(state.telemetry.buzzerMuted, false);
    assert.equal(state.telemetry.buzzerNyala, true);
  } finally {
    await ctx.app.close();
  }
});

test('katup: tutup manual, buka lagi, dan tidak bisa dibuka saat bahaya', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame());

    const closeRes = await command(ctx.base, cookie, 'valve_close');
    assert.equal(closeRes.status, 202);
    const closeId = (await closeRes.json()).command.id;
    ctx.advance(200);
    await postFrame(ctx.base, baseFrame({ uptime: 11, valveTutup: true, valveManual: true, cmdId: closeId }));
    let state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.valveTutup, true);
    assert.equal(state.telemetry.valveManual, true);
    assert.equal(state.telemetry.bahaya, false);
    assert.ok(state.events.some((e) => e.title === 'Perintah tutup manual'));

    const alreadyClosed = await command(ctx.base, cookie, 'valve_close');
    assert.equal(alreadyClosed.status, 409);

    const openRes = await command(ctx.base, cookie, 'valve_open');
    assert.equal(openRes.status, 202);
    const openId = (await openRes.json()).command.id;
    ctx.advance(200);
    await postFrame(ctx.base, baseFrame({ uptime: 12, valveTutup: false, valveManual: false, cmdId: openId }));
    state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.valveTutup, false);
    assert.equal(state.telemetry.valveManual, false);

    // Saat bahaya, katup sudah tertutup otomatis dan perintah buka ditolak.
    ctx.advance(2000);
    await postFrame(ctx.base, dangerFrame({ uptime: 14, cmdId: openId }));
    const openWhileDanger = await command(ctx.base, cookie, 'valve_open');
    assert.equal(openWhileDanger.status, 409);
    assert.match((await openWhileDanger.json()).error, /tidak bisa dibuka/i);

    // Setelah aman, perangkat membuka katup sendiri dan tidak ada perintah tertunda.
    ctx.advance(3000);
    await postFrame(ctx.base, baseFrame({ uptime: 17, cmdId: openId }));
    state = await getState(ctx.base, cookie);
    assert.equal(state.telemetry.valveTutup, false);
    assert.equal(state.telemetry.bahaya, false);
    assert.equal(state.command.pending, null);
  } finally {
    await ctx.app.close();
  }
});

test('validasi perintah sesuai kondisi perangkat', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame());

    assert.equal((await command(ctx.base, cookie, 'mute')).status, 409);
    assert.equal((await command(ctx.base, cookie, 'unmute')).status, 409);
    assert.equal((await command(ctx.base, cookie, 'valve_open')).status, 409);
    assert.equal((await command(ctx.base, cookie, 'tidak_ada')).status, 400);

    ctx.advance(1000);
    await postFrame(ctx.base, baseFrame({ uptime: 11, warmup: true, warmupLeft: 50 }));
    assert.equal((await command(ctx.base, cookie, 'calibrate')).status, 409);

    ctx.advance(1000);
    await postFrame(ctx.base, dangerFrame({ uptime: 12 }));
    assert.equal((await command(ctx.base, cookie, 'buzzer_test')).status, 409);
    assert.equal((await command(ctx.base, cookie, 'calibrate')).status, 409);
  } finally {
    await ctx.app.close();
  }
});

test('perangkat offline, timeout perintah, dan pending ganda', async () => {
  const ctx = await startApp({ commandTtlMs: 5000 });
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame());

    const testRes = await command(ctx.base, cookie, 'buzzer_test');
    assert.equal(testRes.status, 202);
    const testId = (await testRes.json()).command.id;

    const second = await command(ctx.base, cookie, 'valve_close');
    assert.equal(second.status, 409);
    assert.match((await second.json()).error, /menunggu konfirmasi/i);

    // Lewati TTL tapi belum offline (5000 < 8000).
    ctx.advance(5000);
    ctx.app.store.tick();
    let state = await getState(ctx.base, cookie);
    assert.equal(state.device.online, true);
    assert.equal(state.command.pending, null);
    assert.equal(state.command.last.id, testId);
    assert.equal(state.command.last.timeout, true);
    assert.equal(state.command.last.ok, false);
    assert.ok(state.events.some((e) => e.title === 'Perintah gagal: Tes buzzer'));

    // Perangkat tidak mengirim data lebih dari 8 detik -> offline.
    ctx.advance(4000);
    ctx.app.store.tick();
    state = await getState(ctx.base, cookie);
    assert.equal(state.device.online, false);
    assert.ok(state.events.some((e) => e.title === 'Perangkat terputus'));

    const offlineCmd = await command(ctx.base, cookie, 'valve_close');
    assert.equal(offlineCmd.status, 409);
    assert.match((await offlineCmd.json()).error, /tidak terhubung/i);

    // Perangkat kembali mengirim data -> online kembali, status lama tetap ada.
    ctx.advance(1000);
    await postFrame(ctx.base, baseFrame({ uptime: 20 }));
    state = await getState(ctx.base, cookie);
    assert.equal(state.device.online, true);
    assert.ok(state.events.some((e) => e.title === 'Perangkat terhubung kembali'));
  } finally {
    await ctx.app.close();
  }
});

test('Origin asing ditolak untuk permintaan yang mengubah data', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const res = await fetch(`${ctx.base}/api/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie, Origin: 'https://jahat.example' },
      body: JSON.stringify({ cmd: 'mute' }),
    });
    assert.equal(res.status, 403);

    const demo = await fetch(`${ctx.base}/api/demo/scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ gas: true }),
    });
    assert.equal(demo.status, 404);
  } finally {
    await ctx.app.close();
  }
});

test('SSE mengirim snapshot awal', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame());
    const controller = new AbortController();
    const res = await fetch(`${ctx.base}/api/stream`, {
      headers: { cookie },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const deadline = Date.now() + 2000;
    while (!buffer.includes('event: state') && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
    }
    controller.abort();
    await reader.cancel().catch(() => {});
    assert.match(buffer, /event: state/);
    assert.match(buffer, /"location":"Meja Uji"/);
  } finally {
    await ctx.app.close();
  }
});

test('data tersimpan setelah server dimulai ulang', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lpg-guard-test-'));
  try {
    const first = await startApp({ dataDir: dir });
    await postFrame(first.base, dangerFrame());
    await postFrame(first.base, baseFrame({ uptime: 12 }));
    await first.app.close();

    const second = await startApp({ dataDir: dir });
    try {
      const cookie = await login(second.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
      const state = await getState(second.base, cookie);
      assert.equal(state.device.online, false);
      assert.equal(state.telemetry.bahaya, false);
      assert.ok(state.events.some((e) => e.title === 'Gas terdeteksi'));
      assert.ok(state.events.some((e) => e.title === 'Kondisi aman kembali'));
      const samples = await (await fetch(`${second.base}/api/samples?range=15m`, { headers: { cookie } })).json();
      assert.equal(samples.samples.length, 2);
    } finally {
      await second.app.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mode demo: skenario gas, mute, normal, dan hak akses', async () => {
  const ctx = await startApp({ demo: true });
  try {
    const operator = await login(ctx.base, 'operator', 'operator-demo');
    const viewer = await login(ctx.base, 'pemantau', 'pemantau-demo');
    const sim = ctx.app.simulator;
    assert.ok(sim);

    ctx.advance(800);
    sim.step();
    let state = await getState(ctx.base, operator);
    assert.equal(state.demo, true);
    assert.equal(state.device.online, true);
    assert.equal(state.telemetry.bahaya, false);
    assert.equal(state.telemetry.flameEnabled, true);

    const denied = await fetch(`${ctx.base}/api/demo/scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: viewer },
      body: JSON.stringify({ gas: true }),
    });
    assert.equal(denied.status, 403);

    const scenario = await fetch(`${ctx.base}/api/demo/scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: operator },
      body: JSON.stringify({ gas: true }),
    });
    assert.equal(scenario.status, 200);
    assert.deepEqual((await scenario.json()).scenario, { gas: true, api: false });

    ctx.advance(800);
    sim.step();
    state = await getState(ctx.base, operator);
    assert.equal(state.telemetry.bahaya, true);
    assert.equal(state.telemetry.adaGas, true);
    assert.equal(state.telemetry.buzzerNyala, true);
    assert.equal(state.telemetry.valveTutup, true);

    const muteRes = await command(ctx.base, operator, 'mute');
    assert.equal(muteRes.status, 202);
    const muteId = (await muteRes.json()).command.id;

    ctx.advance(800);
    sim.step();
    ctx.advance(800);
    sim.step();
    state = await getState(ctx.base, operator);
    assert.equal(state.telemetry.bahaya, true);
    assert.equal(state.telemetry.buzzerMuted, true);
    assert.equal(state.telemetry.buzzerNyala, false);
    assert.equal(state.command.pending, null);
    assert.equal(state.command.last.id, muteId);
    assert.equal(state.command.last.ok, true);

    await fetch(`${ctx.base}/api/demo/scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: operator },
      body: JSON.stringify({ gas: false, api: false }),
    });
    ctx.advance(800);
    sim.step();
    ctx.advance(800);
    sim.step();
    state = await getState(ctx.base, operator);
    assert.equal(state.telemetry.bahaya, false);
    assert.equal(state.telemetry.buzzerMuted, false);
    assert.equal(state.telemetry.valveTutup, true);
    assert.equal(state.device.online, true);
    assert.equal((await command(ctx.base, operator, 'valve_open')).status, 202);
    sim.step();
    sim.step();
    state = await getState(ctx.base, operator);
    assert.equal(state.telemetry.valveTutup, false);
    assert.equal(state.command.last.ok, true);
  } finally {
    await ctx.app.close();
  }
});

test('v2.4.1: buka hanya oleh operator saat siap, tanpa mengabaikan alarm yang dibisukan', async () => {
  const { app, base } = await startApp();
  try {
    const op = await login(base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const viewer = await login(base, 'pemantau', ENV.LIVE_VIEWER_PASSWORD);
    const frame = { ...enhanced(), build: 2401, flameEnabled: true };
    await postFrame(base, frame);
    assert.equal((await command(base, viewer, 'valve_open')).status, 403);
    for (const patch of [
      { adaGas: true, bahaya: true, buzzerMuted: true },
      { adaApi: true, bahaya: true, buzzerMuted: true },
      { adaGas: true, adaApi: true, bahaya: true, pendingAlarm: 3 },
      { pendingAlarm: 1 }, { pendingAlarm: 2 }, { stable: false }, { fault: true },
      { progress: 5 }, { warmup: true }, { gasEnabled: false }, { relayNyala: true },
      { api: 1400 }, { gas: 312, gasDelta: 172 }
    ]) {
      assert.equal((await postFrame(base, { ...frame, ...patch })).status, 200);
      assert.equal((await command(base, op, 'valve_open')).status, 409, JSON.stringify(patch));
    }
    await postFrame(base, frame);
    const open = await command(base, op, 'valve_open');
    assert.equal(open.status, 202);
    const { id } = (await open.json()).command;
    const poll = await postFrame(base, frame);
    assert.equal((await poll.json()).cmd, 'valve_open');
    await postFrame(base, { ...frame, valveTutup: false, valveManual: false, relayNyala: true, cmdId: id });
    const state = await getState(base, op);
    assert.equal(state.command.last.ok, true);
    assert.ok(state.events.some(e => e.title === 'Perintah buka manual' && /operator/.test(e.detail)));
  } finally { await app.close(); }
});

test('batalkan buka bila kondisi berubah sebelum ESP32 mengambil perintah', async () => {
  const { app, base, advance } = await startApp();
  try {
    const op = await login(base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const frame = { ...enhanced(), build: 2401, uptime: 50 };
    for (const patch of [{ bahaya: true, adaGas: true }, { stable: false }, { uptime: 1 }, { pendingAlarm: 2 }, {}]) {
      await postFrame(base, frame);
      assert.equal((await command(base, op, 'valve_open')).status, 202);
      if (!Object.keys(patch).length) advance(8001);
      const poll = await postFrame(base, { ...frame, ...patch });
      assert.ok(!(await poll.json()).cmd);
      const state = await getState(base, op);
      assert.equal(state.command.last.ok, false);
      assert.equal(state.command.pending, null);
      assert.ok(!(await (await postFrame(base, frame)).json()).cmd);
    }
  } finally { await app.close(); }
});

test('konfirmasi buka tanpa relay ON atau tanpa cmdOk tidak dianggap berhasil', async () => {
  const { app, base } = await startApp();
  try {
    const op = await login(base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    for (const patch of [{}, { valveTutup: false, valveManual: false, relayNyala: true, cmdOk: undefined }]) {
      await postFrame(base, enhanced());
      const { command: request } = await (await command(base, op, 'valve_open')).json();
      await postFrame(base, { ...enhanced(), ...patch, cmdId: request.id });
      assert.equal((await getState(base, op)).command.last.ok, false);
    }
  } finally { await app.close(); }
});

test('insiden tercatat lengkap: pemicu, puncak ADC, mute, katup, dan durasi', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame());

    ctx.advance(1000);
    await postFrame(ctx.base, dangerFrame({ uptime: 11, gas: 1450, gasDelta: 550 }));
    let state = await getState(ctx.base, cookie);
    assert.equal(state.summary.dangerActive, true);
    assert.equal(state.summary.todayIncidents, 1);
    assert.equal(state.incidents.length, 1);
    const activeId = state.incidents[0].id;
    assert.equal(state.summary.activeIncidentId, activeId);
    assert.equal(state.incidents[0].endedAt, null);
    assert.deepEqual(state.incidents[0].causes, ['gas']);

    ctx.advance(1000);
    await postFrame(ctx.base, dangerFrame({ uptime: 12, gas: 1520, gasDelta: 620 }));

    const muteRes = await command(ctx.base, cookie, 'mute');
    const muteId = (await muteRes.json()).command.id;
    ctx.advance(500);
    const poll = await (await postFrame(ctx.base, dangerFrame({ uptime: 12, gas: 1500, gasDelta: 600 }))).json();
    assert.equal(poll.cmd, 'mute');
    ctx.advance(200);
    await postFrame(
      ctx.base,
      dangerFrame({
        uptime: 12,
        gas: 1490,
        gasDelta: 590,
        buzzerMuted: true,
        buzzerNyala: false,
        cmdId: muteId,
      }),
    );

    ctx.advance(2800);
    await postFrame(ctx.base, baseFrame({ uptime: 15, cmdId: muteId }));
    state = await getState(ctx.base, cookie);
    assert.equal(state.summary.dangerActive, false);
    assert.equal(state.summary.activeIncidentId, null);
    assert.equal(state.summary.todayIncidents, 1);
    assert.equal(state.summary.todayMuted, 1);
    const incident = state.incidents[0];
    assert.equal(incident.id, activeId);
    assert.equal(incident.endedAt !== null, true);
    assert.equal(incident.durationMs, 4500);
    assert.equal(incident.peakGas, 1520);
    assert.equal(incident.peakGasDelta, 620);
    assert.equal(incident.mutedDuring, true);
    assert.equal(incident.valveClosed, true);
    assert.equal(incident.closedByReboot, false);
    assert.deepEqual(incident.causes, ['gas']);
  } finally {
    await ctx.app.close();
  }
});

test('insiden ditutup saat perangkat reboot di tengah bahaya', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame({ uptime: 50 }));
    ctx.advance(1000);
    await postFrame(ctx.base, dangerFrame({ uptime: 51 }));
    ctx.advance(2000);
    await postFrame(ctx.base, baseFrame({ uptime: 5 }));
    const state = await getState(ctx.base, cookie);
    assert.equal(state.incidents.length, 1);
    assert.equal(state.incidents[0].closedByReboot, true);
    assert.equal(state.incidents[0].durationMs, 2000);
    assert.equal(state.incidents[0].endedAt !== null, true);
    assert.ok(state.events.some((e) => e.title === 'Perangkat menyala ulang'));
  } finally {
    await ctx.app.close();
  }
});

test('mode atur Wi-Fi lewat perintah: ditolak saat bahaya, berhasil saat aman', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame());

    const res = await command(ctx.base, cookie, 'wifi_setup');
    assert.equal(res.status, 202);
    const pending = (await res.json()).command;
    assert.equal(pending.cmd, 'wifi_setup');

    ctx.advance(1000);
    const reply = await (await postFrame(ctx.base, baseFrame({ uptime: 11 }))).json();
    assert.equal(reply.cmd, 'wifi_setup');
    assert.equal(reply.id, pending.id);

    ctx.advance(200);
    await postFrame(ctx.base, baseFrame({ uptime: 11, cmdId: pending.id, cmdOk: true }));
    let state = await getState(ctx.base, cookie);
    assert.equal(state.command.pending, null);
    assert.equal(state.command.last.ok, true);
    assert.equal(state.command.last.cmd, 'wifi_setup');
    assert.ok(state.events.some((e) => e.title === 'Mode atur Wi-Fi diminta'));

    ctx.advance(1000);
    await postFrame(ctx.base, dangerFrame({ uptime: 12, cmdId: pending.id }));
    const denied = await command(ctx.base, cookie, 'wifi_setup');
    assert.equal(denied.status, 409);
    assert.match((await denied.json()).error, /Wi-Fi/i);
  } finally {
    await ctx.app.close();
  }
});

test('notifikasi push: kunci VAPID, langganan, dan validasi', async () => {
  const ctx = await startApp();
  try {
    const unauth = await fetch(`${ctx.base}/api/push/key`);
    assert.equal(unauth.status, 401);
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    const keyRes = await fetch(`${ctx.base}/api/push/key`, { headers: { cookie } });
    assert.equal(keyRes.status, 200);
    const key = await keyRes.json();
    assert.equal(key.enabled, true);
    assert.ok(typeof key.publicKey === 'string' && key.publicKey.length > 40);
    assert.equal(key.mine, 0);

    const bad = await fetch(`${ctx.base}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ subscription: { endpoint: 'http://tidak-https', keys: {} } }),
    });
    assert.equal(bad.status, 400);

    const sub = {
      endpoint: 'https://push.example.test/send/abc123',
      keys: { p256dh: 'B'.repeat(87), auth: 'C'.repeat(22) },
    };
    const ok = await fetch(`${ctx.base}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ subscription: sub }),
    });
    assert.equal(ok.status, 201);
    assert.equal((await ok.json()).mine, 1);

    const again = await (await fetch(`${ctx.base}/api/push/key`, { headers: { cookie } })).json();
    assert.equal(again.mine, 1);
    assert.equal(again.subscribers, 1);

    const removed = await fetch(`${ctx.base}/api/push/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).mine, 0);

    const noSub = await fetch(`${ctx.base}/api/push/test`, { method: 'POST', headers: { cookie } });
    assert.equal(noSub.status, 409);
  } finally {
    await ctx.app.close();
  }
});

test('rentang grafik panjang 1j, 6j, dan 24j memakai arsip menit', async () => {
  const ctx = await startApp();
  try {
    const cookie = await login(ctx.base, 'operator', ENV.LIVE_OPERATOR_PASSWORD);
    await postFrame(ctx.base, baseFrame());
    ctx.advance(20 * 60_000);
    await postFrame(ctx.base, baseFrame({ uptime: 1300 }));
    const long = await fetch(`${ctx.base}/api/samples?range=1j`, { headers: { cookie } });
    assert.equal(long.status, 200);
    const body = await long.json();
    assert.ok(body.samples.length >= 2);
    for (const range of ['6j', '24j']) {
      const res = await fetch(`${ctx.base}/api/samples?range=${range}`, { headers: { cookie } });
      assert.equal(res.status, 200);
      assert.ok((await res.json()).samples.length >= 2);
    }
    const invalid = await fetch(`${ctx.base}/api/samples?range=99j`, { headers: { cookie } });
    assert.equal(invalid.status, 400);
  } finally {
    await ctx.app.close();
  }
});

test('konfigurasi live wajib punya kunci dan sandi', () => {
  assert.throws(() => createApp({ env: { ...ENV, KUNCI_ALAT: 'pendek' }, demo: false }), /KUNCI_ALAT/);
  assert.throws(() => createApp({ env: { ...ENV, LIVE_OPERATOR_PASSWORD: '' }, demo: false }), /LIVE_OPERATOR_PASSWORD/);
  assert.throws(
    () => createApp({ env: { ...ENV, LIVE_VIEWER_PASSWORD: ENV.LIVE_OPERATOR_PASSWORD }, demo: false }),
    /berbeda/,
  );
});

import {defaults,check} from '../../dashboard/guard.js';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
const enhanced=()=>baseFrame({protocol:1,cfg:defaults,stable:true,fault:false,filtered:145,progress:0,
  pendingAlarm:0,build:2400,otaReady:true,valveTutup:true,valveManual:true,relayNyala:false,gasBaseline:140,gas:145,gasDelta:5});
test('400 absolut dan +400 berbeda, validasi batas, tipe dan histeresis',()=>{
 assert.equal(check([1,400,...defaults.slice(2)],140),'');
 assert.ok(check([1,400,...defaults.slice(2)],390));
 assert.equal(check([0,400,...defaults.slice(2)],390),'');
 for(let i=0;i<15;i++)for(const v of [-1,999999,1.3,'1',null]){
  const c=defaults.slice(); c[i]=v; assert.ok(check(c,140));
 }
});
test('konfigurasi hanya operator, cek nilai lama, alarm, stabilitas, ACK',async()=>{
 const {app,base}=await startApp();
 try{
  const op=await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
  const viewer=await login(base,'pemantau',ENV.LIVE_VIEWER_PASSWORD);
  const frame=enhanced(),cfg=[1,400,...defaults.slice(2)];
  const send=(cookie=op,options={})=>fetch(base+'/api/command',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({cmd:'configure',cfg,baseline:140,previous:defaults,...options})});
  for(const changes of [{protocol:0},{stable:false},{fault:true},{warmup:true},{valveManual:false},{bahaya:true,adaGas:true}]){
   await postFrame(base,{...frame,...changes});assert.equal((await send()).status,409);
  }
  await postFrame(base,frame);
  assert.equal((await send(viewer)).status,403);
  assert.equal((await send(op,{baseline:400})).status,409);
  assert.equal((await send(op,{cfg:[1]})).status,400);
  assert.equal((await send()).status,202);
  const r=await (await postFrame(base,frame)).json();
  assert.deepEqual(r.payload,[140,...defaults,...cfg]);
  await postFrame(base,{...frame,cmdId:r.id,cmdOk:true,cfg,gasMargin:260});
  const state=await getState(base,op);assert.equal(state.command.last.ok,true);
  assert.deepEqual(state.telemetry.cfg,cfg);
 }finally{await app.close();}
});
test('OTA menolak paket rusak, versi lama, viewer dan unduhan tanpa kunci',async()=>{
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const {app,base}=await startApp({env:{OTA_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'})}});
 try{
  const op=await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
  const viewer=await login(base,'pemantau',ENV.LIVE_VIEWER_PASSWORD);
  const frame=enhanced();await postFrame(base,frame);
  const packet=(version)=>{
   const data=Buffer.alloc(2048,233),h=Buffer.alloc(40);h.write('LPG1');h.writeUInt32BE(version,4);
   createHash('sha256').update(data).digest().copy(h,8);
   return Buffer.concat([h,sign('sha256',h,{key:privateKey,dsaEncoding:'ieee-p1363'}),data]);
  };
  const upload=(body,cookie=op)=>fetch(base+'/api/firmware',{method:'POST',headers:{cookie,'Content-Type':'application/octet-stream'},body});
  const bad=packet(2401);bad[140]^=1;
  assert.equal((await upload(bad)).status,400);
  assert.equal((await upload(packet(2400))).status,409);
  const valid=packet(2401);
  assert.equal((await upload(valid,viewer)).status,403);
  assert.equal((await upload(valid)).status,202);
  const image=base+'/api/image?build=2401';
  assert.equal((await fetch(image)).status,401);
  assert.deepEqual(Buffer.from(await (await fetch(image,{headers:{'X-Kunci-Alat':ENV.KUNCI_ALAT}})).arrayBuffer()),valid);
 }finally{await app.close();}
});

test('api hilang tetapi buzzer menunggu operator, riwayat tetap ada setelah mute',async()=>{
 const {app,base}=await startApp();
 try{
  const op=await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
  const frame={...enhanced(),flameEnabled:true};
  await postFrame(base,{...frame,pendingAlarm:2,adaApi:true,bahaya:true,buzzerNyala:true,api:420});
  await postFrame(base,{...frame,pendingAlarm:2,buzzerNyala:true});
  assert.equal((await command(base,op,'valve_open')).status,409);
  const r=await command(base,op,'mute');assert.equal(r.status,202);
  await postFrame(base,{...frame,cmdId:(await r.json()).command.id});
  const state=await getState(base,op);
  assert.equal(state.incidents.length,1);
  assert.deepEqual(state.incidents[0].causes,['api']);
  assert.ok(state.incidents[0].endedAt);
  assert.equal(state.incidents[0].minApi,420);
  await postFrame(base,{...frame,pendingAlarm:1,buzzerNyala:true});
  await postFrame(base,{...frame,pendingAlarm:1,buzzerNyala:true});
  assert.equal((await getState(base,op)).incidents.length,2);
 }finally{await app.close();}
});
test('buzzer dibisukan tidak menghapus insiden gabungan',async()=>{
 const {app,base}=await startApp();
 try{
  const op=await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
  const gas={...enhanced(),bahaya:true,gas:830,gasDelta:690,adaGas:true,buzzerMuted:true};
  await postFrame(base,gas);
  await postFrame(base,{...gas,adaApi:true,flameEnabled:true,api:830,pendingAlarm:2,buzzerNyala:true,buzzerMuted:false});
  const [inc]= (await getState(base,op)).incidents;
  assert.equal(inc.mutedDuring,true);assert.deepEqual(inc.causes,['gas','api']);
 }finally{await app.close();}
});

test('antrean insiden offline tersinkron, dedupe, validasi, dan endpoint riwayat',async()=>{
 const {app,base}=await startApp();
 try{
  const op=await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
  const viewer=await login(base,'pemantau',ENV.LIVE_VIEWER_PASSWORD);
  const rec={id:77,start:1700000000,end:1700000025,peakDelta:275,minApi:120,causes:3,flags:2};
  const frame={...enhanced(),pendingAlarm:3,buzzerNyala:true,valveTutup:true,valveManual:true,adaGas:false,adaApi:false,bahaya:false};
  assert.equal((await postFrame(base,{...enhanced(),rec:{...rec,minApi:5000}})).status,400);
  assert.equal((await postFrame(base,{...frame,rec})).status,200);
  assert.equal((await postFrame(base,{...frame,rec})).status,200);
  const state=await getState(base,op);
  assert.equal(state.incidents.length,1);
  assert.equal(state.telemetry.rec,undefined);
  const inc=state.incidents[0];
  assert.equal(inc.source,'offline');
  assert.deepEqual(inc.causes,['gas','api']);
  assert.equal(inc.gasDetected,true);assert.equal(inc.apiDetected,true);
  assert.equal(inc.durationMs,25000);
  assert.equal(inc.peakGasDelta,275);
  assert.equal(inc.minApi,120);
  assert.equal(inc.valveClosed,true);
  assert.equal(inc.startedAt,new Date(1700000000000).toISOString());
  assert.equal(inc.endedAt,new Date(1700000025000).toISOString());
  const all=await fetch(`${base}/api/incidents?limit=100`,{headers:{cookie:viewer}});
  assert.equal(all.status,200);
  const body=await all.json();
  assert.equal(body.total,1);assert.equal(body.incidents.length,1);
  assert.equal((await fetch(`${base}/api/incidents`)).status,401);
  const approx=await postFrame(base,{...enhanced(),rec:{...rec,id:78,start:0,end:0,flags:10}});
  assert.equal(approx.status,200);
  const after=await getState(base,op);
  assert.equal(after.incidents.length,2);
  const synced=after.incidents.find((i)=>i.source==='offline'&&i.causes.includes('gas')&&i.durationMs===0);
  assert.ok(synced);assert.equal(synced.estimatedTime,true);assert.equal(synced.recovered,true);
 }finally{await app.close();}
});

test('telemetri pemanasan 2.4 dengan baseline sementara 0 tetap diterima',async()=>{
 const {app,base}=await startApp();
 try{
  const frame={...enhanced(),warmup:true,warmupLeft:50,gasBaseline:0,gas:150,gasDelta:150,stable:false,valveTutup:true,valveManual:true};
  const res=await postFrame(base,frame);
  assert.equal(res.status,200);
  const state=await getState(base,await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD));
  assert.equal(state.telemetry.warmup,true);
  assert.equal(state.telemetry.gasBaseline,0);
 }finally{await app.close();}
});

test('penyimpanan cloud menyimpan dan memuat ulang insiden serta kejadian',async()=>{
 let stored=null;
 const cloud={available:true,async load(){return stored;},async save(data){stored=JSON.parse(JSON.stringify(data));return true;},async close(){}};
 const boot=async()=>{
  const app=createApp({env:ENV,demo:false,dataDir:null,cloud,autoTick:false,autoSim:false});
  const addr=await app.listen(0,'127.0.0.1');
  await app.store.loadCloud();
  return {app,base:`http://127.0.0.1:${addr.port}`};
 };
 const first=await boot();
 const rec={id:501,start:1700000000,end:1700000010,peakDelta:200,minApi:250,causes:1,flags:2};
 if((await postFrame(first.base,{...enhanced(),rec})).status!==200)throw new Error('post gagal');
 first.app.store.flush();
 await first.app.store.cloudSave;
 await first.app.close();
 assert.ok(stored && stored.incidents.length===1 && stored.events.length>0);
 const second=await boot();
 try {
  assert.equal(second.app.store.incidents.length,1);
  assert.equal(second.app.store.incidents[0].offlineId,'esp32-01:501');
  assert.ok(second.app.store.events.some((e)=>e.title==='Alarm offline tersinkron'));
 } finally { await second.app.close(); }
});

test('sumber baru setelah mute membunyikan buzzer lagi dengan log yang jelas',async()=>{
 const {app,base}=await startApp();
 try{
  const op=await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
  const gas={...enhanced(),pendingAlarm:1,adaGas:true,bahaya:true,buzzerNyala:true,valveTutup:true,valveManual:true};
  await postFrame(base,gas);
  const r=await command(base,op,'mute');assert.equal(r.status,202);
  const aid=(await r.json()).command.id;
  await postFrame(base,{...gas,pendingAlarm:0,buzzerMuted:true,buzzerNyala:false,cmdId:aid,cmdOk:true});
  const api={...gas,pendingAlarm:2,adaGas:true,adaApi:true,flameEnabled:true,bahaya:true,buzzerMuted:false,buzzerNyala:true};
  await postFrame(base,api);
  const s=await getState(base,op);
  assert.equal(s.telemetry.pendingAlarm,2);
  assert.equal(s.telemetry.buzzerMuted,false);
  assert.ok(s.events.some((e)=>e.title==='Buzzer berbunyi lagi'));
  const r2=await command(base,op,'mute');assert.equal(r2.status,202);
  const aid2=(await r2.json()).command.id;
  await postFrame(base,{...api,pendingAlarm:0,adaApi:true,adaGas:true,bahaya:true,buzzerMuted:true,buzzerNyala:false,cmdId:aid2,cmdOk:true});
  const s2=await getState(base,op);
  assert.equal(s2.telemetry.buzzerMuted,true);
  assert.equal(s2.telemetry.pendingAlarm,0);
 }finally{await app.close();}
});

test('pengakuan alarm terkunci tercatat pada insiden setelah sensor pulih',async()=>{
 const {app,base}=await startApp();
 try{
  const op=await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
  const active={...enhanced(),pendingAlarm:1,adaGas:true,bahaya:true,buzzerNyala:true,valveTutup:true,valveManual:true};
  await postFrame(base,active);
  await postFrame(base,{...active,pendingAlarm:1,adaGas:false,bahaya:false,buzzerNyala:true,valveTutup:true,valveManual:true});
  let state=await getState(base,op);
  assert.equal(state.incidents.length,1);
  assert.equal(state.incidents[0].buzzerLatched,true);
  assert.equal(state.incidents[0].acknowledgedAt,null);
  const r=await command(base,op,'mute');assert.equal(r.status,202);
  const pendingId=(await r.json()).command.id;
  await postFrame(base,{...active,pendingAlarm:0,adaGas:false,bahaya:false,buzzerNyala:false,buzzerMuted:false,valveTutup:true,valveManual:true,cmdId:pendingId,cmdOk:true});
  state=await getState(base,op);
  assert.equal(state.command.last.cmd,'mute');assert.equal(state.command.last.ok,true);
  assert.ok(state.incidents[0].acknowledgedAt);
  assert.equal(state.incidents[0].acknowledgedBy,'operator');
  assert.equal(state.incidents[0].mutedDuring,true);
  assert.equal(state.incidents[0].deviceId,'esp32-01');
  assert.ok(state.events.some((e)=>e.title==='Alarm diakui'));
 }finally{await app.close();}
});

test('tiga operator tim: sandi terpisah, nama dari sesi, konfirmasi dan pencabutan', async () => {
  const db = new Map();
  const cloud = {
    async teamDigest(id) { return db.get(id); },
    async setTeamDigest(id, digest) { db.set(id, digest); },
    async save() { return true; }, async close() {},
  };
  const ctx = await startApp({ cloud });
  const {base} = ctx;
  const post = (path, cookie, body) => fetch(base+'/api/'+path, {
    method:'POST', headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)
  });
  try {
    const owner = await login(base,'operator',ENV.LIVE_OPERATOR_PASSWORD);
    const viewer = await login(base,'pemantau',ENV.LIVE_VIEWER_PASSWORD);
    assert.equal((await post('team/issue',viewer,{name:'abdul'})).status,403);
    assert.equal((await post('team/issue',owner,{name:'operator'})).status,400);
    const sessions={}, secrets={};
    for (const name of ['fijar','faiz','abdul']) {
      assert.equal((await post('login','',{username:name,password:'12345678'})).status,401);
      const issue = await post('team/issue',owner,{name});
      assert.equal(issue.status,200);
      const {secret} = await issue.json();
      secrets[name] = secret;
      sessions[name] = await login(base,name,secret);
      assert.equal((await post('team/issue',sessions[name],{name})).status,403);
      assert.ok(!JSON.stringify(await getState(base,owner)).includes(secret));
      assert.ok(!Array.from(db.values()).includes(secret));
    }
    assert.equal(new Set(Object.values(secrets)).size,3);
    assert.equal((await post('login','',{username:'faiz',password:secrets.abdul})).status,401);
    await postFrame(base,dangerFrame());
    const req = await post('command',sessions.fijar,{cmd:'mute',by:'abdul'});
    assert.equal(req.status,202);
    const {command:pending}=await req.json();
    assert.equal(pending.by,'fijar');
    await postFrame(base,dangerFrame({uptime:11,cmdId:pending.id,buzzerMuted:true,buzzerNyala:false}));
    let state=await getState(base,owner);
    assert.ok(state.events.some(e=>e.title==='Buzzer dimatikan' && e.detail.includes('fijar')));
    assert.equal((await command(base,sessions.faiz,'valve_open')).status,409);
    assert.equal((await command(base,sessions.abdul,'unmute')).status,202);
    ctx.advance(10000);
    ctx.app.store.tick();
    state=await getState(base,owner);
    assert.ok(state.events.some(e=>e.detail.includes('faiz') && e.title.includes('ditolak')));
    assert.ok(state.events.some(e=>e.detail.includes('abdul') && e.detail.includes('timeout')));
    await post('team/issue',owner,{name:'fijar'});
    assert.equal((await fetch(base+'/api/state',{headers:{cookie:sessions.fijar}})).status,401);
    assert.equal((await post('login','',{username:'fijar',password:secrets.fijar})).status,401);
    await getState(base,sessions.abdul);
  } finally { await ctx.app.close(); }
});

test('sandi latihan hanya berlaku untuk tiga akun di simulator lokal',async()=>{
  const ctx=await startApp({demo:true});
  try {
    for (const name of ['fijar','faiz','abdul']) {
      const cookie=await login(ctx.base,name,'12345678');
      const res=await fetch(ctx.base+'/api/session',{headers:{cookie}});
      assert.deepEqual((await res.json()).user,{name,role:'operator'});
    }
  } finally { await ctx.app.close(); }
});
