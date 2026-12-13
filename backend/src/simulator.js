import { randomUUID } from 'node:crypto';
import { iso, check, blocked, types } from './guard.js';

export class Simulator {
  constructor(g) {
    check(g.sim, 403);
    this.g = g;
    this.start = g.now();
    this.bootId = randomUUID();
    this.seq = 0;
    this.frame = 0;
    this.mode = 'normal';
    this.alarm = g.active
      ? {
          incidentId: g.active.incidentId,
          latched: true,
          openedAt: g.active.openedAt,
          causes: g.active.causes,
          activeTriggers: [],
        }
      : null;
    this.armed = !this.alarm && !g.last;
    this.cache = new Map();
    this.work = [];
    this.test = null;
    this.nextReply = 'normal';
    g.send = (wire) => this.work.push({ wire, at: g.now() + 350, reply: this.nextReply });
    this.connect();
  }
  base() {
    return { schemaVersion: 1, deviceId: this.g.device, bootId: this.bootId, linkId: this.linkId };
  }
  connect() {
    this.linkId = randomUUID();
    this.connected = true;
    this.g.pathReady = true;
    this.g.presence({ ...this.base(), status: 'online' });
    this.sample();
  }
  scenario(s) {
    if (['reject', 'timeout', 'late'].includes(s)) {
      this.nextReply = s;
      return;
    }
    if (s === 'offline') {
      this.armed = false;
      this.test = null;
      this.connected = false;
      this.g.presence({ ...this.base(), status: 'offline' });
      return;
    }
    if (s === 'reconnect' || s === 'reboot') {
      this.armed = false;
      this.test = null;
      if (s === 'reboot') {
        this.bootId = randomUUID();
        this.seq = 0;
        this.start = this.g.now();
      }
      this.connect();
      return;
    }
    if (s === 'local-check' || s === 'arm') {
      check(
        this.mode === 'normal' && this.connected,
        409,
        'Pilih Normal dan sambungkan simulator terlebih dahulu',
      );
      if (s === 'local-check') {
        this.alarm = null;
        this.armed = false;
      } else {
        check(!this.alarm, 409, 'Simulasikan pemeriksaan lokal dahulu');
        this.armed = true;
      }
    } else {
      check(
        ['normal', 'warm-up', 'gas', 'api', 'keduanya', 'fault', 'warm-fire', 'clock', 'stale'].includes(
          s,
        ),
      );
      this.mode = s;
      if (s !== 'normal') {
        this.armed = false;
        this.test = null;
      }
    }
    this.sample();
  }
  state() {
    const mode = this.mode,
      now = this.g.now(),
      sync = mode !== 'clock';
    const gas = ['gas', 'keduanya'].includes(mode),
      flame = ['api', 'keduanya', 'warm-fire'].includes(mode);
    const warming = ['warm-up', 'warm-fire'].includes(mode),
      fault = mode === 'fault';
    const active = [...(gas ? ['gas'] : []), ...(flame ? ['flame'] : [])];
    if (active.length) {
      this.alarm ??= { incidentId: randomUUID(), latched: true, openedAt: iso(now), causes: [] };
      this.alarm.causes = [...new Set([...this.alarm.causes, ...active])];
      this.test = null;
      this.armed = false;
    }
    if (this.alarm) this.alarm.activeTriggers = active;
    return {
      ...this.base(),
      seq: this.seq,
      clockSynced: sync,
      sampledAt: sync ? iso(now) : null,
      uptimeMs: now - this.start,
      firmwareVersion: 'sim-1.0',
      configRevision: 1,
      rssiDbm: -54,
      gas: {
        health: fault ? 'fault' : warming ? 'warming' : 'ready',
        rawAdc: fault
          ? null
          : gas
            ? 1690
            : Math.round(1190 + 32 * Math.sin(this.frame / 4) + 16 * Math.cos(this.frame * 1.7)),
        detected: warming || fault ? null : gas,
        baselineAdc: 1200,
        thresholdAdc: 1350,
      },
      flame: { health: 'ready', rawAdc: flame ? 870 : Math.round(2180 + 21 * Math.cos(this.frame / 8) + 9 * Math.sin(this.frame * 1.4)), detected: flame, thresholdAdc: 1500 },
      alarm: structuredClone(this.alarm),
      outputs: {
        buzzer: this.alarm ? 'alarm' : this.test === 'BUZZER_TEST' ? 'test' : 'off',
        relayEnergized: this.test === 'RELAY_TEST',
        valvePosition: 'unknown',
      },
      capabilities: {
        benchMode: true,
        benchArmed: this.armed,
        buzzerTest: true,
        relayTest: true,
        outputStop: true,
        valveFeedback: false,
      },
    };
  }
  sample() {
    if (!this.connected || this.mode === 'stale') return;
    this.seq++;
    this.frame++;
    this.g.ingest(this.state());
    this.next = this.g.now() + 2000;
  }
  execute(w, reject = false) {
    if (this.cache.has(w.commandId)) return this.cache.get(w.commandId);
    let reason = 'OK';
    if (
      w.targetBootId !== this.bootId ||
      w.targetLinkId !== this.linkId ||
      w.deviceId !== this.g.device ||
      !this.connected
    )
      reason = 'SESSION';
    else if (
      !(
        Date.parse(w.issuedAt) <= this.g.now() &&
        this.g.now() < Date.parse(w.expiresAt) &&
        Date.parse(w.expiresAt) - Date.parse(w.issuedAt) === 5000
      )
    )
      reason = 'EXPIRED';
    else if (reject || !Object.hasOwn(types, w.type) || blocked(this.state(), w.type))
      reason = 'INTERLOCK';
    else if (w.type === 'OUTPUT_STOP') {
      this.armed = false;
      this.test = null;
    } else {
      this.test = w.type;
      this.until = this.g.now() + (w.type === 'BUZZER_TEST' ? 2000 : 1000);
    }
    const result = {
      ...this.base(),
      commandId: w.commandId,
      reason,
      status: reason === 'OK' ? 'APPLIED' : 'REJECTED',
      outputs: this.state().outputs,
    };
    this.cache.set(w.commandId, result);
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value);
    return result;
  }
  tick() {
    const now = this.g.now();
    if (this.test && now >= this.until) {
      this.test = null;
      this.sample();
    }
    for (const item of this.work.filter((i) => i.at <= now)) {
      this.work.splice(this.work.indexOf(item), 1);
      if (item.result) {
        this.g.result(item.result);
        continue;
      }
      this.nextReply = 'normal';
      if (!this.connected || item.wire.targetLinkId !== this.linkId) continue;
      const result = this.execute(item.wire, item.reply === 'reject');
      if (item.reply === 'late') this.work.push({ at: now + 8000, result });
      else if (item.reply !== 'timeout') this.g.result(result);
      this.sample();
    }
    if (now >= this.next) this.sample();
  }
}
