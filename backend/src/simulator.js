export function createDemoSimulator(store, { auto = true, intervalMs = 800 } = {}) {
  const CLEAR_MS = 1200;
  const scenario = { gas: false, api: false };
  const startedAt = store.now();

  let gasActive = false;
  let gasClearSince = 0;
  let apiActive = false;
  let apiClearSince = 0;
  let muted = false;
  let valveManual = true;
  let testUntil = 0;
  let gasBaseline = 900;
  let ackId = 0;
  let ackOk = true;
  let nextCommand = null;
  let stepCount = 0;
  let timer = null;

  function applyCommand(cmd) {
    const danger = gasActive || apiActive;
    if (cmd === 'mute') {
      if (!danger) return false;
      muted = true;
      return true;
    }
    if (cmd === 'unmute') {
      muted = false;
      return true;
    }
    if (cmd === 'valve_close') {
      valveManual = true;
      return true;
    }
    if (cmd === 'valve_open') {
      if (danger) return false;
      valveManual = false;
      return true;
    }
    if (cmd === 'buzzer_test') {
      if (danger) return false;
      testUntil = store.now() + 1500;
      return true;
    }
    if (cmd === 'calibrate') {
      if (danger) return false;
      gasBaseline = 900;
      return true;
    }
    return false;
  }

  function step() {
    const now = store.now();
    stepCount += 1;

    if (nextCommand && nextCommand.cmd) {
      const { cmd, id } = nextCommand;
      nextCommand = null;
      ackOk = applyCommand(cmd);
      ackId = id;
    }

    const noise = Math.round(Math.sin(stepCount * 0.7) * 8 + Math.cos(stepCount * 1.9) * 5);
    const gas = scenario.gas ? 1490 + noise : 900 + noise;
    const api = scenario.api ? 360 + Math.abs(noise) : 4095 - Math.abs(noise);

    if (scenario.gas) {
      gasActive = true;
      gasClearSince = 0;
    } else if (gasActive) {
      if (!gasClearSince) gasClearSince = now;
      if (now - gasClearSince >= CLEAR_MS) {
        gasActive = false;
        gasClearSince = 0;
      }
    } else {
      gasClearSince = 0;
    }

    if (scenario.api) {
      apiActive = true;
      apiClearSince = 0;
    } else if (apiActive) {
      if (!apiClearSince) apiClearSince = now;
      if (now - apiClearSince >= CLEAR_MS) {
        apiActive = false;
        apiClearSince = 0;
      }
    } else {
      apiClearSince = 0;
    }

    const danger = gasActive || apiActive;
    if (!danger) muted = false;

    if (danger) valveManual = true;
    const valveTutup = valveManual;
    const buzzerNyala = (danger && !muted) || (!danger && now < testUntil);

    const frame = {
      fw: 'demo-2.0',
      id: store.deviceId,
      gas,
      gasBaseline,
      gasDelta: gas - gasBaseline,
      gasMargin: 150,
      gasEnabled: true,
      api,
      flameThreshold: 1500,
      flameEnabled: true,
      warmup: false,
      warmupLeft: 0,
      adaGas: gasActive,
      adaApi: apiActive,
      bahaya: danger,
      buzzerMuted: muted,
      buzzerNyala,
      valveTutup,
      valveManual,
      relayNyala: !valveTutup,
      uptime: Math.floor((now - startedAt) / 1000),
      rssi: -52,
      ip: '127.0.0.1',
      ssid: 'Demo Lokal',
      cmdId: ackId,
      cmdOk: ackOk,
    };

    const reply = store.ingest(frame);
    if (reply && reply.cmd) nextCommand = reply;
  }

  function start() {
    if (timer) return;
    timer = setInterval(step, intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function setScenario(next) {
    const now = store.now();
    if (next && typeof next.gas === 'boolean') {
      if (scenario.gas && !next.gas && gasActive && !gasClearSince) gasClearSince = now;
      scenario.gas = next.gas;
    }
    if (next && typeof next.api === 'boolean') {
      if (scenario.api && !next.api && apiActive && !apiClearSince) apiClearSince = now;
      scenario.api = next.api;
    }
    store.emit();
  }

  function seedHistory() {
    if (store.samples.length || store.events.length) return;
    const end = store.now();
    const start = end - 280_000;
    for (let i = 0; i <= 140; i += 1) {
      const t = start + i * 2000;
      const noise = Math.round(Math.sin(i * 0.55) * 10 + Math.cos(i * 1.3) * 6);
      const seeded = {
        t,
        gas: 900 + noise,
        api: 4095 - Math.round(Math.abs(noise) / 2),
        gasDelta: noise,
        gasBaseline: 900,
        gasMargin: 150,
        gasEnabled: true,
        flameEnabled: true,
        flameThreshold: 1500,
        warmup: false,
        bahaya: false,
      };
      store.samples.push(seeded);
      if (typeof store.updateBucket === 'function') store.updateBucket(seeded);
    }
  }

  seedHistory();
  if (auto) start();

  return { scenario, step, start, stop, setScenario };
}
