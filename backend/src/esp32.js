import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { check, iso } from './guard.js';
import { benchBuzzer } from './bench-buzzer.js';

const sha = (s) => createHash('sha256').update(String(s)).digest();
const names = { VALVE_CLOSE: 'tutup', ALARM_RESET: 'reset' };
const flags = ['adaGas', 'adaApi', 'alarmGas', 'alarmApi', 'valveTutup', 'pemanasan', 'berhasil'];
const adc = (n) => Number.isInteger(n) && n >= 0 && n <= 4095;
const clamp = (n) => Math.max(0, Math.min(4095, n));

export function httpBridge(g, key) {
  check(!g.sim && typeof key === 'string' && key.length >= 16, 500, 'KUNCI_ALAT minimal 16 karakter');
  let bootId, linkId, seq, startedAt, warming, lastMode;
  let number = 0, pending = null;
  const buzzer = benchBuzzer(() => g.now());
  g.pathReady = true;

  function connect() {
    bootId = randomUUID();
    linkId = randomUUID();
    seq = 0;
    startedAt = g.now();
    g.presence({ schemaVersion: 1, deviceId: g.device, bootId, linkId, status: 'online' });
  }
  g.send = (wire) => {
    number = Math.max(number + 1, Math.floor(g.now() / 1000));
    pending = { number, wire };
  };
  const accept = (p, viaWifi = false) => {
    // New detector frames intentionally use ack=-1; an older backend rejects
    // them instead of treating a detector as a remotely controllable valve.
    check(p && typeof p === 'object', 400, 'data tidak valid');
    if (p.detectorV1 === true) {
      check(p.ack === -1, 400, 'protokol detektor tidak valid');
      p = { ...p, ack: 0 };
    }
    check(['gas', 'api', 'margin', 'batasApi'].every((k) => adc(p[k])) &&
      Number.isInteger(p.naik) && Math.abs(p.naik) <= 4095 &&
      flags.every((k) => typeof p[k] === 'boolean') &&
      Number.isSafeInteger(p.ack) && p.ack >= 0, 400, 'data tidak valid');
    check((!p.adaGas || (p.alarmGas && !p.pemanasan)) && (!p.adaApi || p.alarmApi) &&
      (!(p.alarmGas || p.alarmApi) || p.valveTutup), 400, 'data tidak konsisten');

    check(p.monitorOnly === undefined || typeof p.monitorOnly === 'boolean', 400, 'monitorOnly tidak valid');
    const monitor = p.monitorOnly === true;
    const detector = p.detectorV1 === true;
    check(p.detectorV1 === undefined || typeof p.detectorV1 === 'boolean', 400, 'detectorV1 tidak valid');
    check(!(monitor && detector), 400, 'mode bertentangan');
    if (detector) {
      const health = ['ready', 'warming', 'unknown', 'fault'];
      const gasOnly = p.gasOnlyBench === true;
      const muted = p.benchBuzzerMuted === true;
      const readyToSilence = p.benchBuzzerReady === true;
      check(['gasOnlyBench', 'benchBuzzerMuted', 'benchBuzzerReady'].every(
        (k) => p[k] === undefined || typeof p[k] === 'boolean'), 400);
      check(!(muted || readyToSilence) || (gasOnly && p.gasHealth === 'ready' &&
        !p.storageFault && p.alarmGas && !p.alarmApi && !p.adaGas && !p.adaApi), 400);
      check(health.includes(p.gasHealth) && health.includes(p.flameHealth) &&
        typeof p.storageFault === 'boolean' && typeof p.localReset === 'boolean' &&
        typeof p.buzzerOn === 'boolean' && p.valveTutup && p.ack === 0 && !p.berhasil &&
        p.pemanasan === (p.gasHealth === 'warming') &&
        (!p.adaGas || p.gasHealth === 'ready') && (!p.adaApi || p.flameHealth === 'ready') &&
        (!p.localReset || (!p.storageFault && p.gasHealth === 'ready' &&
          (p.flameHealth === 'ready' || (gasOnly && !g.active?.causes.includes('flame'))) &&
          !p.alarmGas && !p.alarmApi && !p.adaGas && !p.adaApi)) &&
        p.buzzerOn === ((p.alarmGas || p.alarmApi) && !muted),
        400, 'data detektor tidak valid');
    }
    const mode = detector ? 'detector' : monitor ? 'monitor' : 'legacy';
    if (monitor) {
      check(!p.adaGas && !p.adaApi && !p.alarmGas && !p.alarmApi && p.ack === 0 &&
        typeof p.benchBuzzer === 'boolean' && typeof p.benchRelay === 'boolean',
        400, 'data monitor tidak valid');
      check(!g.active, 409, 'Insiden sebelumnya perlu diperiksa sebelum mode monitor');
    }
    if (!bootId || mode !== lastMode || (p.pemanasan && warming === false)) {
      connect();
      pending = null;
    }
    lastMode = mode;
    warming = p.pemanasan;
    const time = iso(g.now());
    const pick = (gas, flame) => [gas && 'gas', flame && 'flame'].filter(Boolean);
    let causes = pick(p.alarmGas, p.alarmApi);
    // Only a locally confirmed reset may clear a detector incident. A reboot,
    // loss of calibration, or storage fault must never silently clear it.
    if (detector && g.active && !p.localReset)
      causes = [...new Set([...g.active.causes, ...causes])];
    const base = monitor || p.pemanasan || (detector && p.gasHealth !== 'ready') ? null : clamp(p.gas - p.naik);
    const outputs = {
      buzzer: detector ? (p.buzzerOn ? 'alarm' : 'off') : monitor ? (p.benchBuzzer ? 'test' : 'off') : causes.length ? 'alarm' : 'off',
      relayEnergized: detector ? false : monitor ? p.benchRelay : !p.valveTutup,
      valvePosition: 'unknown',
    };
    if (!monitor && !detector && pending && p.ack === pending.number) {
      const { wire } = pending;
      pending = null;
      g.result({
        schemaVersion: 1, deviceId: g.device, commandId: wire.commandId,
        bootId: wire.targetBootId, linkId: wire.targetLinkId, outputs,
        status: p.berhasil ? 'APPLIED' : 'REJECTED',
        reason: p.berhasil ? 'SELESAI' : 'MASIH_BERBAHAYA',
      });
    }
    g.ingest({
      schemaVersion: 1, deviceId: g.device, bootId, linkId, seq: ++seq,
      clockSynced: true, sampledAt: time, uptimeMs: g.now() - startedAt, configRevision: 1,
      firmwareVersion: detector ? 'bench-detector-1.0' : monitor ? 'bench-monitor-1.0' : 'deteksi_gas_web', rssiDbm: null,
      ...(detector ? { storageFault: p.storageFault } : {}),
      gas: {
        health: detector ? p.gasHealth : p.pemanasan ? 'warming' : monitor ? 'unknown' : 'ready', rawAdc: p.gas, baselineAdc: base,
        thresholdAdc: base === null ? null : clamp(base + p.margin),
        detected: monitor || p.pemanasan || (detector && p.gasHealth !== 'ready') ? null : p.adaGas,
      },
      flame: { health: detector ? p.flameHealth : monitor ? 'unknown' : 'ready', rawAdc: p.api,
        thresholdAdc: monitor || (detector && p.flameHealth !== 'ready') ? null : p.batasApi,
        detected: monitor || (detector && p.flameHealth !== 'ready') ? null : p.adaApi },
      alarm: causes.length ? {
        incidentId: g.active?.incidentId ?? randomUUID(), latched: true, causes,
        activeTriggers: pick(p.adaGas, p.adaApi), openedAt: null,
      } : null,
      outputs,
      capabilities: {
        benchMode: false, benchArmed: false, relayTest: false, buzzerTest: false,
        outputStop: false, valveFeedback: false, valve: !monitor && !detector,
      },
    });
    const silence = buzzer.observe(viaWifi ? p : {}, linkId);
    if (monitor || detector) return silence;
    if (pending && (g.latest?.commandId !== pending.wire.commandId ||
      g.latest.status !== 'PENDING' || Date.parse(pending.wire.expiresAt) <= g.now())) {
      if (g.latest?.status !== 'PENDING') pending = null;
      return '0';
    }
    return pending ? `${pending.number} ${names[pending.wire.type]}` : '0';
  };
  return {
    accept,
    buzzer,
    post(given, p) {
      check(timingSafeEqual(sha(given || ''), sha(key)), 401, 'kunci salah');
      return accept(p, true);
    },
  };
}
