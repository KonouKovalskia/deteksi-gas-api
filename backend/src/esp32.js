import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { check, iso } from './guard.js';

const sha = (s) => createHash('sha256').update(String(s)).digest();
const names = { VALVE_CLOSE: 'tutup', ALARM_RESET: 'reset' };
const flags = ['adaGas', 'adaApi', 'alarmGas', 'alarmApi', 'valveTutup', 'pemanasan', 'berhasil'];
const adc = (n) => Number.isInteger(n) && n >= 0 && n <= 4095;
const clamp = (n) => Math.max(0, Math.min(4095, n));

export function httpBridge(g, key) {
  check(!g.sim && typeof key === 'string' && key.length >= 16, 500, 'KUNCI_ALAT minimal 16 karakter');
  let bootId, linkId, seq, startedAt, warming, lastMonitor;
  let number = 0, pending = null;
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
  const accept = (p) => {
    check(['gas', 'api', 'margin', 'batasApi'].every((k) => adc(p[k])) &&
      Number.isInteger(p.naik) && Math.abs(p.naik) <= 4095 &&
      flags.every((k) => typeof p[k] === 'boolean') &&
      Number.isSafeInteger(p.ack) && p.ack >= 0, 400, 'data tidak valid');
    check((!p.adaGas || (p.alarmGas && !p.pemanasan)) && (!p.adaApi || p.alarmApi) &&
      (!(p.alarmGas || p.alarmApi) || p.valveTutup), 400, 'data tidak konsisten');

    check(p.monitorOnly === undefined || typeof p.monitorOnly === 'boolean', 400, 'monitorOnly tidak valid');
    const monitor = p.monitorOnly === true;
    if (monitor) {
      check(!p.adaGas && !p.adaApi && !p.alarmGas && !p.alarmApi && p.ack === 0 &&
        typeof p.benchBuzzer === 'boolean' && typeof p.benchRelay === 'boolean',
        400, 'data monitor tidak valid');
      check(!g.active, 409, 'Insiden sebelumnya perlu diperiksa sebelum mode monitor');
    }
    if (!bootId || monitor !== lastMonitor || (p.pemanasan && warming === false)) {
      connect();
      pending = null;
    }
    lastMonitor = monitor;
    warming = p.pemanasan;
    const time = iso(g.now());
    const pick = (gas, flame) => [gas && 'gas', flame && 'flame'].filter(Boolean);
    const causes = pick(p.alarmGas, p.alarmApi);
    const base = monitor || p.pemanasan ? null : clamp(p.gas - p.naik);
    const outputs = {
      buzzer: monitor ? (p.benchBuzzer ? 'test' : 'off') : causes.length ? 'alarm' : 'off',
      relayEnergized: monitor ? p.benchRelay : !p.valveTutup,
      valvePosition: 'unknown',
    };
    if (!monitor && pending && p.ack === pending.number) {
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
      firmwareVersion: monitor ? 'bench-monitor-1.0' : 'deteksi_gas_web', rssiDbm: null,
      gas: {
        health: p.pemanasan ? 'warming' : monitor ? 'unknown' : 'ready', rawAdc: p.gas, baselineAdc: base,
        thresholdAdc: base === null ? null : clamp(base + p.margin),
        detected: monitor || p.pemanasan ? null : p.adaGas,
      },
      flame: { health: monitor ? 'unknown' : 'ready', rawAdc: p.api,
        thresholdAdc: monitor ? null : p.batasApi, detected: monitor ? null : p.adaApi },
      alarm: causes.length ? {
        incidentId: g.active?.incidentId ?? randomUUID(), latched: true, causes,
        activeTriggers: pick(p.adaGas, p.adaApi), openedAt: null,
      } : null,
      outputs,
      capabilities: {
        benchMode: false, benchArmed: false, relayTest: false, buzzerTest: false,
        outputStop: false, valveFeedback: false, valve: !monitor,
      },
    });
    if (monitor) return '0';
    if (pending && (g.latest?.commandId !== pending.wire.commandId ||
      g.latest.status !== 'PENDING' || Date.parse(pending.wire.expiresAt) <= g.now())) {
      if (g.latest?.status !== 'PENDING') pending = null;
      return '0';
    }
    return pending ? `${pending.number} ${names[pending.wire.type]}` : '0';
  };
  return {
    accept,
    post(given, p) {
      check(timingSafeEqual(sha(given || ''), sha(key)), 401, 'kunci salah');
      return accept(p);
    },
  };
}
