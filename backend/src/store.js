import { check, valveOpenBlock } from '../../dashboard/guard.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fail } from './errors.js';

export const COMMANDS = ['configure','ota','mute', 'unmute', 'valve_close', 'valve_open', 'buzzer_test', 'calibrate', 'wifi_setup'];
export const RANGES = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1j': 3_600_000,
  '6j': 21_600_000,
  '24j': 86_400_000,
};

const SAMPLE_WINDOW_MS = 15 * 60_000;
const MAX_SAMPLES = 1000;
const MAX_BUCKETS = 1500;
const MAX_POINTS = 480;
const MAX_EVENTS = 200;
const MAX_INCIDENTS = 500;
const iso = (ms) => new Date(ms).toISOString();
const isBool = (v) => typeof v === 'boolean';
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

const LABELS = {
  configure:'Pengaturan sensor', ota:'Mulai OTA',
  mute: 'Matikan buzzer',
  unmute: 'Nyalakan buzzer',
  valve_close: 'Tutup katup',
  valve_open: 'Buka katup',
  buzzer_test: 'Tes buzzer',
  calibrate: 'Kalibrasi sensor gas',
  wifi_setup: 'Mode atur Wi-Fi',
};

const REJECT_HINT = {
  mute: 'Buzzer sudah tidak berbunyi atau kondisi sudah aman.',
  unmute: 'Tidak ada alarm aktif.',
  valve_open: 'Periksa alarm dan kesiapan sensor di Monitor.',
  valve_close: 'Periksa perintah relay di Monitor.',
  buzzer_test: 'Tes buzzer tidak dijalankan saat bahaya aktif.',
  calibrate: 'Kalibrasi membutuhkan sensor gas yang siap dan kondisi aman.',
  wifi_setup: 'Mode atur Wi-Fi tidak bisa dibuka saat bahaya aktif.',
};

const wibDay = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} dtk`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} mnt ${s % 60} dtk`;
  return `${Math.floor(m / 60)} jam ${m % 60} mnt`;
}

function causeList(f) {
  const out = [];
  if (f.adaGas) out.push('gas');
  if (f.adaApi) out.push('api');
  return out;
}

function causeText(list) {
  const names = list.map((c) => (c === 'gas' ? 'Gas' : 'Api'));
  if (names.length === 2) return 'Gas dan api';
  return names[0] || '';
}

function dangerTitle(causes) {
  if (causes.length === 2) return 'Gas dan api terdeteksi';
  return causes[0] === 'api' ? 'Api terdeteksi' : 'Gas terdeteksi';
}

function dangerDetail(f) {
  const parts = [];
  if (f.adaGas) parts.push(`Gas ${f.gas} ADC (+${Math.max(0, f.gasDelta)} dari baseline ${f.gasBaseline})`);
  if (f.adaApi) parts.push(`Api ${f.api} ADC (batas < ${f.flameThreshold})`);
  return parts.join(' · ');
}

function normalizeFrame(raw, deviceId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(400, 'Data alat tidak valid.');
  if (raw.id !== undefined && raw.id !== deviceId) fail(400, 'ID alat tidak dikenal.');

  const flags = [
    'gasEnabled', 'flameEnabled', 'warmup', 'adaGas', 'adaApi', 'bahaya',
    'buzzerMuted', 'buzzerNyala', 'valveTutup', 'valveManual',
  ];
  for (const key of flags) {
    if (!isBool(raw[key])) fail(400, `Field ${key} harus boolean.`);
  }

  const numbers = [
    ['gas', 0, 4095],
    ['gasBaseline', 0, 4095],
    ['gasDelta', -4095, 4095],
    ['gasMargin', 0, 4095],
    ['api', 0, 4095],
    ['flameThreshold', 0, 4095],
    ['uptime', 0, Number.MAX_SAFE_INTEGER],
  ];
  for (const [key, min, max] of numbers) {
    if (!isInt(raw[key], min, max)) fail(400, `Field ${key} tidak valid.`);
  }
  if (raw.warmupLeft !== undefined && !isInt(raw.warmupLeft, 0, 86_400)) fail(400, 'Field warmupLeft tidak valid.');
  if (raw.rssi !== undefined && raw.rssi !== null && !isInt(raw.rssi, -150, 10)) fail(400, 'Field rssi tidak valid.');
  if (raw.ip !== undefined && (typeof raw.ip !== 'string' || raw.ip.length > 40)) fail(400, 'Field ip tidak valid.');
  if (raw.ssid !== undefined && (typeof raw.ssid !== 'string' || raw.ssid.length > 40)) fail(400, 'Field ssid tidak valid.');
  if (raw.fw !== undefined && (typeof raw.fw !== 'string' || raw.fw.length > 24)) fail(400, 'Field fw tidak valid.');
  if (raw.cmdId !== undefined && !isInt(raw.cmdId, 0, 4_294_967_295)) fail(400, 'Field cmdId tidak valid.');
  if (raw.cmdOk !== undefined && !isBool(raw.cmdOk)) fail(400, 'Field cmdOk tidak valid.');
  if (raw.relayNyala !== undefined && !isBool(raw.relayNyala)) fail(400, 'Field relayNyala tidak valid.');
  if (raw.bahaya !== (raw.adaGas || raw.adaApi)) fail(400, 'Status bahaya tidak konsisten.');

  let protocol = {};
  if (raw.protocol === 1) {
    const pendingAlarm = raw.pendingAlarm === undefined ? 0 : raw.pendingAlarm;
    const filtered = raw.filtered === undefined ? raw.gas : raw.filtered;
    const progress = raw.progress === undefined ? 0 : raw.progress;
    if (!isInt(pendingAlarm, 0, 3)) fail(400, 'Field pendingAlarm tidak valid.');
    if (!isInt(filtered, 0, 4095)) fail(400, 'Field filtered tidak valid.');
    if (!isInt(progress, -1, 100)) fail(400, 'Field progress tidak valid.');
    if (!Array.isArray(raw.cfg) || raw.cfg.length !== 15 || !raw.cfg.every(Number.isInteger)) {
      fail(400, 'Field cfg tidak valid.');
    }
    const cfgError = check(raw.cfg, raw.warmup && raw.gasBaseline === 0 ? 140 : raw.gasBaseline);
    if (cfgError) fail(400, `Konfigurasi perangkat tidak valid: ${cfgError}`);
    if (typeof raw.stable !== 'boolean' || typeof raw.fault !== 'boolean' || typeof raw.otaReady !== 'boolean') {
      fail(400, 'Field status protokol tidak valid.');
    }
    if (!isInt(raw.build, 2400, 2_147_483_647)) fail(400, 'Field build tidak valid.');
    protocol = {
      pendingAlarm,
      cfg: raw.cfg,
      stable: raw.stable,
      fault: raw.fault,
      filtered,
      build: raw.build,
      otaReady: raw.otaReady,
      progress,
    };
  }

  let rec = null;
  if (raw.rec !== undefined) {
    const r = raw.rec;
    if (
      !r || typeof r !== 'object' || Array.isArray(r) ||
      !isInt(r.id, 1, 0xffffffff) ||
      !isInt(r.start, 0, 2_000_000_000) ||
      !isInt(r.end, 0, 2_000_000_000) ||
      !isInt(r.peakDelta, 0, 4095) ||
      !isInt(r.minApi, 0, 4095) ||
      !isInt(r.causes, 1, 3) ||
      !isInt(r.flags, 0, 63) ||
      (r.start > 0 && r.end > 0 && r.end < r.start)
    ) {
      fail(400, 'Field rec tidak valid.');
    }
    rec = { id: r.id, start: r.start, end: r.end, peakDelta: r.peakDelta, minApi: r.minApi, causes: r.causes, flags: r.flags };
  }

  return {
    ...protocol,
    ...(rec ? { rec } : {}),
    fw: raw.fw || '?',
    gas: raw.gas,
    gasBaseline: raw.gasBaseline,
    gasDelta: raw.gasDelta,
    gasMargin: raw.gasMargin,
    gasEnabled: raw.gasEnabled,
    api: raw.api,
    flameThreshold: raw.flameThreshold,
    flameEnabled: raw.flameEnabled,
    warmup: raw.warmup,
    warmupLeft: raw.warmupLeft || 0,
    adaGas: raw.adaGas,
    adaApi: raw.adaApi,
    bahaya: raw.bahaya,
    buzzerMuted: raw.buzzerMuted,
    buzzerNyala: raw.buzzerNyala,
    valveTutup: raw.valveTutup,
    valveManual: raw.valveManual,
    relayNyala: raw.relayNyala === undefined ? !raw.valveTutup : raw.relayNyala,
    uptime: raw.uptime,
    rssi: raw.rssi ?? null,
    ip: raw.ip || '',
    ssid: raw.ssid || '',
    cmdId: raw.cmdId || 0,
    cmdOk: raw.cmdOk === true,
  };
}

export class Store {
  constructor({
    demo = false,
    filePath = null,
    now = Date.now,
    location = 'Rumah Idaman',
    deviceId = 'esp32-01',
    onlineMs = 8000,
    commandTtlMs = 8000,
  } = {}) {
    this.demo = demo;
    this.filePath = filePath;
    this.now = now;
    this.location = location;
    this.deviceId = deviceId;
    this.onlineMs = onlineMs;
    this.commandTtlMs = commandTtlMs;

    this.latest = null;
    this.lastSeen = 0;
    this.online = false;
    this.samples = [];
    this.events = [];
    this.pending = null;
    this.lastCommand = null;
    this.dangerSince = null;
    this.incidents = [];
    this.unacknowledgedIncidentIds = [];
    this.nextIncidentId = 1;
    this.lastActor = null;
    this.buckets = [];
    this.notify = null;
    this.listeners = new Set();
    this.nextEventId = 1;
    this.nextCmdId = Math.max(Math.floor(now() / 1000), 1);
    this.simulator = null;
    this.saveTimer = null;
    this.dirty = false;
    this.cloud = null;
    this.cloudReady = false;
    this.lastCloudJson = null;
    this.cloudSave = null;

    this.load();
  }

  load() {
    if (!this.filePath || !existsSync(this.filePath)) return;
    try {
      const data = JSON.parse(readFileSync(this.filePath, 'utf8'));
      if (data && typeof data === 'object') {
        this.latest = data.latest || null;
        this.lastSeen = Number.isFinite(data.lastSeen) ? data.lastSeen : 0;
        this.samples = Array.isArray(data.samples) ? data.samples.filter((s) => Number.isFinite(s?.t)) : [];
        this.buckets = Array.isArray(data.buckets) ? data.buckets.filter((b) => Number.isFinite(b?.t)) : [];
        this.events = Array.isArray(data.events) ? data.events.slice(0, MAX_EVENTS) : [];
        this.lastCommand = data.lastCommand || null;
        this.dangerSince = Number.isFinite(data.dangerSince) ? data.dangerSince : null;
        this.incidents = Array.isArray(data.incidents)
          ? data.incidents.filter((i) => Number.isFinite(i?.startedAt)).slice(0, MAX_INCIDENTS)
          : [];
        this.unacknowledgedIncidentIds = Array.isArray(data.unacknowledgedIncidentIds)
          ? data.unacknowledgedIncidentIds.filter((id) => this.incidents.some((i) => i.id === id))
          : this.incidents
              .filter((i) => (i.buzzerLatched || i.endedAt == null) && !i.acknowledgedAt)
              .map((i) => i.id);
        this.nextIncidentId = Number.isFinite(data.nextIncidentId)
          ? data.nextIncidentId
          : this.incidents.length + 1;
        this.nextEventId = Number.isFinite(data.nextEventId) ? data.nextEventId : this.events.length + 1;
        this.nextCmdId = Math.max(
          Number.isFinite(data.nextCmdId) ? data.nextCmdId : 1,
          Math.floor(this.now() / 1000),
        );
      }
    } catch {
      // Berkas rusak diabaikan; server mulai dengan riwayat kosong.
    }
    this.online = false;
    this.pending = null;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (err) {
        console.error('Gagal memberi tahu panel:', err?.message || err);
      }
    }
  }

  async loadCloud(cloud = this.cloud) {
    this.cloud = cloud;
    if (!cloud) return;
    const data = await cloud.load();
    this.cloudReady = Boolean(cloud.available);
    if (data && typeof data === 'object') {
      const incidentMap = new Map();
      for (const i of [...(Array.isArray(data.incidents) ? data.incidents : []), ...this.incidents]) {
        if (!i || !Number.isFinite(i.startedAt)) continue;
        const key = i.offlineId || i.id;
        const prev = incidentMap.get(key);
        if (!prev || (i.acknowledgedAt && !prev.acknowledgedAt)) incidentMap.set(key, i);
      }
      this.incidents = [...incidentMap.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_INCIDENTS);
      this.unacknowledgedIncidentIds = [
        ...new Set([
          ...(this.unacknowledgedIncidentIds || []),
          ...(Array.isArray(data.unacknowledgedIncidentIds) ? data.unacknowledgedIncidentIds : []),
        ]),
      ].filter((id) => this.incidents.some((i) => i.id === id));
      if (Number.isFinite(data.nextIncidentId)) {
        this.nextIncidentId = Math.max(this.nextIncidentId, data.nextIncidentId);
      }
      const eventMap = new Map();
      for (const e of [...(Array.isArray(data.events) ? data.events : []), ...this.events]) {
        if (e && typeof e.id === 'string') eventMap.set(e.id, e);
      }
      this.events = [...eventMap.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, MAX_EVENTS);
      if (Number.isFinite(data.nextEventId)) this.nextEventId = Math.max(this.nextEventId, data.nextEventId);
      this.lastCloudJson = JSON.stringify(this.cloudPayload());
    }
  }

  cloudPayload() {
    return {
      incidents: this.incidents,
      unacknowledgedIncidentIds: this.unacknowledgedIncidentIds,
      nextIncidentId: this.nextIncidentId,
      events: this.events.slice(0, MAX_EVENTS),
      nextEventId: this.nextEventId,
    };
  }

  pushCloud() {
    if (!this.cloud || !this.cloudReady) return;
    const payload = this.cloudPayload();
    const json = JSON.stringify(payload);
    if (json === this.lastCloudJson) return;
    this.lastCloudJson = json;
    this.cloudSave = this.cloud.save(payload).then((ok) => {
      if (!ok) this.lastCloudJson = null;
    }).catch((err) => {
      this.lastCloudJson = null;
      console.error('Sinkron database gagal:', err?.message || err);
    });
  }

  async closeCloud() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.flush();
    if (this.cloudSave) await this.cloudSave.catch(() => {});
    if (this.cloud) await this.cloud.close().catch(() => {});
  }

  markDirty() {
    if (!this.filePath && !this.cloud) return;
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 2000);
    this.saveTimer.unref?.();
  }

  flush() {
    if (!this.dirty) return;
    if (!this.filePath && !this.cloud) {
      this.dirty = false;
      return;
    }
    if (this.filePath) {
      try {
        mkdirSync(dirname(this.filePath), { recursive: true });
        writeFileSync(
          this.filePath,
          JSON.stringify({
            latest: this.latest,
            lastSeen: this.lastSeen,
            samples: this.samples,
            buckets: this.buckets,
            events: this.events,
            lastCommand: this.lastCommand,
            dangerSince: this.dangerSince,
            incidents: this.incidents,
            unacknowledgedIncidentIds: this.unacknowledgedIncidentIds,
            nextIncidentId: this.nextIncidentId,
            nextEventId: this.nextEventId,
            nextCmdId: this.nextCmdId,
          }),
        );
        this.dirty = false;
      } catch (err) {
        console.error('Gagal menyimpan data:', err?.message || err);
      }
    } else {
      this.dirty = false;
    }
    if (this.cloud) this.pushCloud();
  }

  close() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.flush();
    this.listeners.clear();
  }

  log(type, level, title, detail = '') {
    const event = {
      id: `ev-${this.nextEventId++}`,
      at: iso(this.now()),
      type,
      level,
      title,
      detail,
    };
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    if (this.notify) {
      try {
        this.notify(event);
      } catch (err) {
        console.error('Notifikasi gagal dikirim:', err?.message || err);
      }
    }
  }

  resolveCommand(f) {
    if (!this.pending || f.cmdId !== this.pending.id) return;
    const p = this.pending;
    this.pending = null;
    const now = this.now();
    const valve = p.cmd === 'valve_open' || p.cmd === 'valve_close';
    const mismatch = valve && f.cmdOk && (f.valveTutup !== (p.cmd === 'valve_close') || f.relayNyala === f.valveTutup);
    this.lastCommand = {
      id: p.id,
      cmd: p.cmd,
      ok: f.cmdOk && !mismatch,
      ...(mismatch ? { reason: 'Status relay tidak sesuai dengan perintah. Periksa perangkat.' } : {}),
      by: p.by,
      at: iso(now),
      timeout: false,
    };
    if (mismatch) {
      this.log('control', 'warn', 'Periksa relay katup', this.lastCommand.reason);
    } else if (!f.cmdOk) {
      const hint = REJECT_HINT[p.cmd] ? ` ${REJECT_HINT[p.cmd]}` : '';
      this.log('control', 'warn', `Perintah gagal: ${LABELS[p.cmd] || p.cmd}`, `Ditolak perangkat.${hint}`.trim());
    } else if (p.cmd==='configure'||p.cmd==='ota'){
      this.log('control','info',LABELS[p.cmd],p.cmd==='ota'?'Permintaan diterima. Periksa nomor build setelah restart.':'Diterapkan oleh '+p.by+' · '+f.cfg?.join(', '));
    } else if (p.cmd === 'buzzer_test') {
      this.log('control', 'info', 'Tes buzzer dijalankan', `Oleh ${p.by}.`);
    } else if (p.cmd === 'calibrate') {
      this.log('control', 'info', 'Kalibrasi ulang sensor gas', `Baseline baru: ${f.gasBaseline} ADC.`);
    } else if (p.cmd === 'wifi_setup') {
      this.log(
        'device',
        'info',
        'Mode atur Wi-Fi diminta',
        `Oleh ${p.by}. ESP32 membuka hotspot LPG-Guard-Setup; sambungkan HP lalu buka http://192.168.4.1.`,
      );
    } else if (['mute', 'unmute', 'valve_close', 'valve_open'].includes(p.cmd)) {
      this.lastActor = { cmd: p.cmd, by: p.by };
    }
    if (p.cmd === 'mute' && f.cmdOk) {
      const targets = new Set(this.unacknowledgedIncidentIds || []);
      const active = this.activeIncident();
      if (active) targets.add(active.id);
      for (const inc of this.incidents) {
        if (!targets.has(inc.id)) continue;
        if (!inc.acknowledgedAt) inc.acknowledgedAt = now;
        inc.acknowledgedBy = p.by;
        inc.mutedDuring = true;
      }
      this.unacknowledgedIncidentIds = [];
      this.lastLatchedIncidentId = null;
      this.markDirty();
    } else if (p.cmd === 'unmute' && f.cmdOk) {
      const active = this.activeIncident();
      if (active) {
        active.acknowledgedAt = null;
        active.acknowledgedBy = null;
      }
    }
  }

  actorText(cmd) {
    if (!this.lastActor || this.lastActor.cmd !== cmd) return '';
    return ` (oleh ${this.lastActor.by} melalui dashboard)`;
  }

  activeIncident() {
    return this.incidents.find((i) => i.endedAt == null) || null;
  }

  openIncident(f, now) {
    const incident = {
      id: `inc-${this.nextIncidentId++}`,
      deviceId: this.deviceId,
      startedAt: now,
      endedAt: null,
      durationMs: null,
      causes: causeList(f),
      gasDetected: !!f.adaGas,
      apiDetected: !!f.adaApi,
      peakGas: f.gas,
      peakGasDelta: f.gasDelta,
      minApi: f.api,
      mutedDuring: f.buzzerMuted,
      valveClosed: f.valveTutup,
      closedByReboot: false,
      recovered: false,
      buzzerLatched: false,
      acknowledgedAt: null,
      acknowledgedBy: null,
      source: 'sensor',
    };
    this.incidents.unshift(incident);
    if (this.incidents.length > MAX_INCIDENTS) this.incidents.length = MAX_INCIDENTS;
    if (!this.unacknowledgedIncidentIds.includes(incident.id)) this.unacknowledgedIncidentIds.push(incident.id);
    return incident;
  }

  updateIncident(incident, f) {
    if (!incident) return;
    for (const cause of causeList(f)) {
      if (!incident.causes.includes(cause)) incident.causes.push(cause);
      if (cause === 'gas') incident.gasDetected = true;
      if (cause === 'api') incident.apiDetected = true;
    }
    incident.peakGas = Math.max(incident.peakGas, f.gas);
    incident.peakGasDelta = Math.max(incident.peakGasDelta, f.gasDelta);
    incident.minApi = Math.min(incident.minApi, f.api);
    if (f.buzzerMuted) incident.mutedDuring = true;
    if (f.valveTutup) incident.valveClosed = true;
  }

  closeIncident(now, extra = {}) {
    const incident = this.activeIncident();
    if (!incident) return null;
    incident.endedAt = now;
    incident.durationMs = Math.max(0, now - incident.startedAt);
    Object.assign(incident, extra);
    return incident;
  }

  logTransitions(base, f, now) {
    const causes = causeList(f);
    const prevCauses = base ? causeList(base) : [];

    if (!base) {
      if (f.bahaya) {
        this.dangerSince = now;
        this.openIncident(f, now);
        this.log('alarm', 'danger', dangerTitle(causes), dangerDetail(f));
      }
    } else if (!base.bahaya && f.bahaya) {
      this.dangerSince = now;
      this.openIncident(f, now);
      this.log('alarm', 'danger', dangerTitle(causes), dangerDetail(f));
    } else if (base.bahaya && !f.bahaya) {
      const duration = this.dangerSince ? formatDuration((now - this.dangerSince) / 1000) : null;
      const closing = this.activeIncident();
      this.closeIncident(now);
      if (closing) {
        closing.buzzerLatched = Boolean(f.pendingAlarm);
        if (f.buzzerMuted) closing.mutedDuring = true;
        if (f.valveTutup) closing.valveClosed = true;
        if (f.pendingAlarm) {
          if (!this.unacknowledgedIncidentIds.includes(closing.id)) this.unacknowledgedIncidentIds.push(closing.id);
        } else {
          this.unacknowledgedIncidentIds = this.unacknowledgedIncidentIds.filter((id) => id !== closing.id);
        }
      }
      this.dangerSince = null;
      this.log(
        'alarm',
        'ok',
        'Kondisi aman kembali',
        f.pendingAlarm
          ? `Sensor sudah aman${duration ? ` setelah ${duration}` : ''}. Buzzer masih menunggu konfirmasi operator.`
          : duration
            ? `Bahaya berlangsung ${duration}. Alarm dan buzzer siap lagi.`
            : 'Alarm dan buzzer siap lagi.',
      );
    } else if (base.bahaya && f.bahaya) {
      const added = causes.filter((c) => !prevCauses.includes(c));
      const removed = prevCauses.filter((c) => !causes.includes(c));
      if (added.length) this.log('alarm', 'danger', `Bahaya bertambah: ${causeText(added).toLowerCase()}`, dangerDetail(f));
      if (removed.length) this.log('alarm', 'warn', `${causeText(removed)} tidak lagi terdeteksi`, 'Masih ada bahaya lain.');
    }
    if (f.bahaya) this.updateIncident(this.activeIncident(), f);
    if (!f.bahaya && !base) this.dangerSince = null;

    if (base && f.bahaya && base.buzzerMuted !== f.buzzerMuted) {
      if (f.buzzerMuted) {
        this.log(
          'control',
          'warn',
          'Buzzer dimatikan',
          `Suara dibisukan${this.actorText('mute')}. Status bahaya tetap aktif sampai sensor kembali normal.`,
        );
      } else if (this.lastActor?.cmd === 'unmute') {
        const active = this.activeIncident();
        if (active) {
          active.acknowledgedAt = null;
          active.acknowledgedBy = null;
        }
        this.log(
          'control',
          'info',
          'Buzzer dinyalakan lagi',
          `Buzzer akan berbunyi selama bahaya masih terdeteksi${this.actorText('unmute')}.`,
        );
      } else {
        this.log(
          'control',
          'warn',
          'Buzzer berbunyi lagi',
          'Sumber bahaya baru terdeteksi setelah alarm diakui. Tekan Matikan Buzzer untuk membisukan kembali.',
        );
      }
    }

    if (base && base.valveTutup !== f.valveTutup) {
      if (f.valveTutup) {
        if (f.bahaya || f.pendingAlarm) {
          this.log('control', 'warn', 'Perintah tutup otomatis', 'ESP32 memerintahkan relay OFF karena alarm.');
        } else if (this.lastActor?.cmd === 'valve_close') {
          this.log('control', 'info', 'Perintah tutup manual', `Relay OFF${this.actorText('valve_close')}.`);
        } else {
          this.log('control', 'info', 'Perintah tutup katup', 'ESP32 melaporkan perintah relay OFF.');
        }
      } else if (this.lastActor?.cmd === 'valve_open') {
        this.log('control', 'info', 'Perintah buka manual', `Relay ON${this.actorText('valve_open')}.`);
      } else {
        this.log('control', 'warn', 'Perintah buka tanpa konfirmasi operator', 'ESP32 melaporkan perintah relay ON. Periksa perangkat.');
      }
    }

    if (base && base.warmup && !f.warmup) {
      this.log('device', 'ok', 'Sensor gas siap', `Baseline ${f.gasBaseline} ADC.`);
    }
    if (base && !base.warmup && f.warmup) {
      this.log('device', 'info', 'Pemanasan sensor gas dimulai', 'Deteksi gas aktif setelah pemanasan selesai.');
    }
  }

  recordOfflineIncident(rec, now, frame) {
    const offlineId = `${this.deviceId}:${rec.id}`;
    if (this.incidents.some((i) => i.offlineId === offlineId)) return false;
    const accurate = !(rec.flags & 8) && rec.start >= 1_700_000_000 && rec.end >= rec.start && rec.end > 0;
    const startedAt = accurate ? rec.start * 1000 : now;
    const endedAt = accurate ? rec.end * 1000 : now;
    const causes = [];
    if (rec.causes & 1) causes.push('gas');
    if (rec.causes & 2) causes.push('api');
    const incident = {
      id: `inc-${this.nextIncidentId++}`,
      deviceId: this.deviceId,
      offlineId,
      startedAt,
      endedAt,
      durationMs: accurate ? Math.max(0, endedAt - startedAt) : 0,
      causes,
      gasDetected: !!(rec.causes & 1),
      apiDetected: !!(rec.causes & 2),
      peakGas: Math.min(4095, Math.max(0, (frame.gasBaseline || 0) + rec.peakDelta)),
      peakGasDelta: rec.peakDelta,
      minApi: rec.minApi,
      mutedDuring: !!(rec.flags & 1),
      valveClosed: !!(rec.flags & 2),
      closedByReboot: !!(rec.flags & 4),
      recovered: !accurate,
      estimatedTime: !accurate || !!(rec.flags & 8),
      buzzerLatched: false,
      acknowledgedAt: null,
      acknowledgedBy: null,
      source: 'offline',
    };
    this.incidents.push(incident);
    this.incidents.sort((a, b) => b.startedAt - a.startedAt);
    if (this.incidents.length > MAX_INCIDENTS) this.incidents.length = MAX_INCIDENTS;
    const timeNote = accurate
      ? `Waktu ${iso(startedAt)} – ${iso(endedAt)}.`
      : 'Waktu perkiraan: memakai waktu penerimaan server.';
    this.log(
      'alarm',
      'warn',
      'Alarm offline tersinkron',
      `${causeText(causes)} · puncak gas +${rec.peakDelta} ADC · api terendah ${rec.minApi} ADC. ${timeNote}`,
    );
    this.markDirty();
    return true;
  }

  ingest(rawFrame) {
    const f = normalizeFrame(rawFrame, this.deviceId);
    const offlineRec = f.rec || null;
    if (f.rec) delete f.rec;
    const now = this.now();
    const prev = this.latest;
    const wasOnline = this.online;
    const rebooted = !!prev && f.uptime + 5 < prev.uptime;

    this.resolveCommand(f);
    // Recheck on the device poll. Never deliver an old open request after an alarm or reset.
    if (this.pending?.cmd === 'valve_open') {
      const p = this.pending;
      const expired = now - p.at >= this.commandTtlMs;
      const reason = expired ? 'Waktu konfirmasi habis.' :
        rebooted || !wasOnline || now - this.lastSeen > this.onlineMs ? 'Koneksi ESP32 berubah.' :
        valveOpenBlock(f);
      if (reason) {
        this.pending = null;
        this.lastCommand = { id: p.id, cmd: p.cmd, by: p.by, at: iso(now), ok: false, timeout: expired, reason };
        this.log('control', 'warn', 'Permintaan buka dibatalkan', reason);
      }
    }

    if (!wasOnline) {
      this.log(
        'device',
        'info',
        prev ? 'Perangkat terhubung kembali' : 'Perangkat terhubung',
        `${f.fw}${f.ip ? ` · ${f.ip}` : ''}`,
      );
    }
    if (rebooted) {
      if (this.activeIncident()) this.closeIncident(now, { closedByReboot: true });
      this.dangerSince = null;
      this.log(
        'device',
        'warn',
        'Perangkat menyala ulang',
        prev?.bahaya
          ? 'Status bahaya sebelumnya tidak berlaku lagi sampai data baru masuk.'
          : 'ESP32 memulai ulang.',
      );
    }

    const base = rebooted ? null : prev;
    this.logTransitions(base, f, now);
    if (offlineRec) this.recordOfflineIncident(offlineRec, now, f);
    // Recover alarms that started and cleared between two telemetry frames.
    const missed=(f.pendingAlarm||0)&~(base?.pendingAlarm||0)&~((f.adaGas?1:0)|(f.adaApi?2:0));
    if(missed&&!f.bahaya&&!offlineRec){
      const recovered={...f,adaGas:!!(missed&1),adaApi:!!(missed&2)};
      const incident = this.openIncident(recovered,now);
      this.closeIncident(now,{recovered:true,buzzerLatched:Boolean(f.pendingAlarm),source:'offline-recovered'});
      if (f.pendingAlarm && !this.unacknowledgedIncidentIds.includes(incident.id)) {
        this.unacknowledgedIncidentIds.push(incident.id);
      } else if (!f.pendingAlarm) {
        this.unacknowledgedIncidentIds = this.unacknowledgedIncidentIds.filter((id) => id !== incident.id);
      }
      this.log('alarm','warn','Alarm tersimpan dari ESP32',causeText(causeList(recovered))+' · waktu penerimaan, bukan waktu pemicu');
    }
    if(base?.pendingAlarm&&!f.pendingAlarm&&!f.bahaya)
      this.log('control','info','Alarm diakui',`Buzzer dimatikan setelah sensor pulih${this.actorText('mute')}.`);
    this.lastActor = null;

    this.latest = { ...f, receivedAt: iso(now) };
    this.lastSeen = now;
    this.online = true;

    if (f.gasEnabled || f.flameEnabled) {
      const sample = {
        t: now,
        gas: f.gas,
        api: f.api,
        gasDelta: f.gasDelta,
        gasBaseline: f.gasBaseline,
        gasMargin: f.gasMargin,
        gasEnabled: f.gasEnabled,
        flameEnabled: f.flameEnabled,
        flameThreshold: f.flameThreshold,
        warmup: f.warmup,
        bahaya: f.bahaya,
      };
      this.samples.push(sample);
      this.updateBucket(sample);
      const cutoff = now - SAMPLE_WINDOW_MS;
      while (this.samples.length && (this.samples[0].t < cutoff || this.samples.length > MAX_SAMPLES)) {
        this.samples.shift();
      }
    }

    this.markDirty();
    this.emit();
    return this.pending ? { cmd: this.pending.cmd, id: this.pending.id, payload:this.pending.payload } : { cmd: null, id: 0 };
  }

  tick() {
    const now = this.now();
    let changed = false;

    if (this.online && now - this.lastSeen > this.onlineMs) {
      this.online = false;
      this.log(
        'device',
        'warn',
        'Perangkat terputus',
        `Tidak ada data lebih dari ${Math.round(this.onlineMs / 1000)} detik. Kondisi terakhir belum tentu kondisi sekarang.`,
      );
      changed = true;
    }

    if (this.pending && now - this.pending.at >= this.commandTtlMs) {
      const p = this.pending;
      this.pending = null;
      this.lastCommand = {
        id: p.id,
        cmd: p.cmd,
        ok: false,
        by: p.by,
        at: iso(now),
        timeout: true,
      };
      this.log('control', 'warn', `Perintah gagal: ${LABELS[p.cmd] || p.cmd}`, 'Perangkat tidak merespons (timeout).');
      changed = true;
    }

    if (changed) {
      this.markDirty();
      this.emit();
    }
  }

  submitCommand(cmd, by, options={}) {
    if (!COMMANDS.includes(cmd)) fail(400, 'Perintah tidak dikenal.');
    const now = this.now();
    if (!this.online || !this.latest || now - this.lastSeen > this.onlineMs) {
      fail(409, 'Perangkat sedang tidak terhubung. Perintah tidak dikirim.');
    }
    if (this.pending) fail(409, 'Masih ada perintah yang menunggu konfirmasi perangkat.');
    const t = this.latest;

    let payload;
    if (cmd === 'valve_open') {
      const reason = valveOpenBlock(t);
      if (reason) fail(409, reason);
    }
    if(t.pendingAlarm && !['mute','valve_close'].includes(cmd))fail(409,'Akui alarm terlebih dahulu.');
    if(t.cfg && t.progress>0 && !['mute','unmute','valve_close'].includes(cmd))fail(409,'Pembaruan berlangsung.');
    if(t.cfg && ['calibrate','configure','ota'].includes(cmd) &&
       (!t.stable||t.fault||t.warmup||t.bahaya))fail(409,'Tunggu sinyal stabil dan alarm selesai.');
    if(cmd==='configure'||cmd==='ota'){
      if(!t.cfg||this.demo||!t.valveManual||!t.valveTutup)fail(409,'Perlu firmware kompatibel dan katup ditutup manual.');
      if(cmd==='configure'){
        if(options.baseline!==t.gasBaseline||JSON.stringify(options.previous)!==JSON.stringify(t.cfg))fail(409,'Konfigurasi berubah. Muat ulang nilai alat.');
        const error=check(options.cfg,t.gasBaseline);
        if(error)fail(400,error);
        payload=[t.gasBaseline,...t.cfg,...options.cfg];
      }else{
        if(!t.otaReady||!isInt(options.build,t.build+1,2147483647))fail(409,'OTA tidak tersedia atau versi lama.');
        payload=[options.build];
      }
    } else if (cmd === 'mute') {
      if (!t.bahaya&&!t.pendingAlarm) fail(409, 'Buzzer tidak sedang berbunyi.');
      if (t.buzzerMuted) fail(409, 'Buzzer sudah dimatikan.');
    } else if (cmd === 'unmute') {
      if (!t.bahaya) fail(409, 'Tidak ada alarm aktif.');
      if (!t.buzzerMuted) fail(409, 'Buzzer sedang berbunyi.');
    } else if (cmd === 'valve_close') {
      if (t.valveTutup) fail(409, 'Perintah tutup sudah aktif.');
    } else if (cmd === 'buzzer_test') {
      if (t.bahaya) fail(409, 'Buzzer sedang berbunyi karena bahaya.');
    } else if (cmd === 'calibrate') {
      if(t.cfg&&(!t.valveTutup||!t.valveManual))fail(409,'Tutup katup terlebih dahulu.');
      if(options.manual!==undefined){
        if(!t.cfg||!isInt(options.manual,30,3944)||Math.abs(t.gas-options.manual)>40||check(t.cfg,options.manual))
          fail(400,'Baseline harus dekat dengan pembacaan udara bersih dan sesuai ambang.');
        payload=[options.manual];
      }
      if (!t.gasEnabled) fail(409, 'Sensor gas sedang dinonaktifkan.');
      if (t.warmup) fail(409, 'Tunggu pemanasan sensor gas selesai.');
      if (t.bahaya) fail(409, 'Kalibrasi tidak bisa dilakukan saat bahaya masih terdeteksi.');
    } else if (cmd === 'wifi_setup') {
      if (t.bahaya) fail(409, 'Mode atur Wi-Fi tidak bisa dibuka saat gas atau api masih terdeteksi.');
    }

    this.nextCmdId = Math.max(Math.floor(now / 1000), this.nextCmdId + 1);
    if (this.nextCmdId > 4_294_967_295) this.nextCmdId = 1;
    this.pending = { id: this.nextCmdId, cmd, by, at: now, payload };
    this.markDirty();
    this.emit();
    return { id: this.pending.id, cmd, by, at: iso(now) };
  }

  updateBucket(sample) {
    const minute = Math.floor(sample.t / 60_000) * 60_000;
    let bucket = this.buckets[this.buckets.length - 1];
    if (!bucket || bucket.t !== minute) {
      bucket = {
        t: minute,
        gasSum: 0,
        gasCount: 0,
        apiSum: 0,
        apiCount: 0,
        deltaSum: 0,
        deltaCount: 0,
        gasBaseline: sample.gasBaseline,
        gasMargin: sample.gasMargin,
        gasEnabled: sample.gasEnabled,
        flameEnabled: sample.flameEnabled,
        flameThreshold: sample.flameThreshold,
        warmup: true,
        bahaya: false,
      };
      this.buckets.push(bucket);
      if (this.buckets.length > MAX_BUCKETS) this.buckets.shift();
    }
    bucket.gasSum += sample.gas;
    bucket.gasCount += 1;
    bucket.apiSum += sample.api;
    bucket.apiCount += 1;
    bucket.deltaSum += sample.gasDelta;
    bucket.deltaCount += 1;
    bucket.gasBaseline = sample.gasBaseline;
    bucket.gasMargin = sample.gasMargin;
    bucket.gasEnabled = sample.gasEnabled;
    bucket.flameEnabled = sample.flameEnabled;
    bucket.flameThreshold = sample.flameThreshold;
    if (sample.bahaya) bucket.bahaya = true;
    if (!sample.warmup) bucket.warmup = false;
  }

  samplePoint(sample) {
    return {
      at: iso(sample.t),
      gas: sample.gas,
      api: sample.api,
      gasDelta: sample.gasDelta,
      gasBaseline: sample.gasBaseline,
      gasMargin: sample.gasMargin,
      gasEnabled: sample.gasEnabled,
      flameEnabled: sample.flameEnabled,
      flameThreshold: sample.flameThreshold,
      warmup: sample.warmup,
      bahaya: sample.bahaya,
    };
  }

  downsample(points, max = MAX_POINTS) {
    if (points.length <= max) return points;
    const out = [];
    const step = points.length / max;
    for (let i = 0; i < max; i += 1) {
      const start = Math.floor(i * step);
      const end = Math.min(points.length, Math.max(start + 1, Math.floor((i + 1) * step)));
      const slice = points.slice(start, end);
      const last = slice[slice.length - 1];
      let gas = 0;
      let api = 0;
      let gasDelta = 0;
      let bahaya = false;
      let gasMax = -Infinity;
      let apiMin = Infinity;
      for (const p of slice) {
        gas += p.gas;
        api += p.api;
        gasDelta += p.gasDelta;
        if (p.bahaya) bahaya = true;
        if (p.gas > gasMax) gasMax = p.gas;
        if (p.api < apiMin) apiMin = p.api;
      }
      out.push({
        ...last,
        gas: Math.round(gasMax),
        api: Math.round(apiMin),
        gasDelta: Math.round(Math.max(...slice.map((p) => p.gasDelta))),
        bahaya,
      });
    }
    return out;
  }

  getSamples(range) {
    const span = RANGES[range];
    if (!span) fail(400, 'Rentang waktu tidak dikenal.');
    const now = this.now();
    const cutoff = now - span;
    if (span <= SAMPLE_WINDOW_MS) {
      const points = this.samples.filter((s) => s.t >= cutoff).map((s) => this.samplePoint(s));
      return this.downsample(points);
    }
    const rawCutoff = now - SAMPLE_WINDOW_MS;
    const archived = this.buckets
      .filter((b) => b.t + 60_000 <= rawCutoff && b.t >= cutoff && b.gasCount > 0)
      .map((b) =>
        this.samplePoint({
          t: b.t + 30_000,
          gas: Math.round(b.gasSum / b.gasCount),
          api: Math.round(b.apiSum / b.apiCount),
          gasDelta: Math.round(b.deltaSum / b.deltaCount),
          gasBaseline: b.gasBaseline,
          gasMargin: b.gasMargin,
          gasEnabled: b.gasEnabled,
          flameEnabled: b.flameEnabled,
          flameThreshold: b.flameThreshold,
          warmup: b.warmup,
          bahaya: b.bahaya,
        }),
      );
    const raw = this.samples
      .filter((s) => s.t >= Math.max(cutoff, rawCutoff))
      .map((s) => this.samplePoint(s));
    return this.downsample([...archived, ...raw]);
  }

  formatIncident(incident) {
    const causes = incident.causes || [];
    return {
      ...incident,
      deviceId: incident.deviceId || this.deviceId,
      gasDetected: causes.includes('gas'),
      apiDetected: causes.includes('api'),
      active: incident.endedAt == null,
      kind: causes.length === 2 ? 'gas_api' : causes[0] || 'unknown',
      source: incident.source || 'sensor',
      startedAt: iso(incident.startedAt),
      endedAt: incident.endedAt != null ? iso(incident.endedAt) : null,
      acknowledgedAt: incident.acknowledgedAt != null ? iso(incident.acknowledgedAt) : null,
    };
  }

  allIncidents() {
    return this.incidents.map((i) => this.formatIncident(i));
  }

  summary(now) {
    const today = wibDay(now);
    const todayIncidents = this.incidents.filter((i) => wibDay(i.startedAt) === today);
    const active = this.activeIncident();
    return {
      todayIncidents: todayIncidents.length,
      todayMuted: todayIncidents.filter((i) => i.mutedDuring).length,
      totalIncidents: this.incidents.length,
      activeIncidentId: active ? active.id : null,
      dangerActive: !!active,
    };
  }

  snapshot() {
    const now = this.now();
    return {
      time: iso(now),
      demo: this.demo,
      source: this.demo ? 'Simulasi' : 'ESP32',
      device: {
        id: this.deviceId,
        location: this.location,
        online: this.online,
        onlineMs: this.onlineMs,
        ageMs: this.latest ? Math.max(0, now - this.lastSeen) : null,
      },
      telemetry: this.latest,
      command: {
        pending: this.pending ? { ...this.pending, at: iso(this.pending.at) } : null,
        last: this.lastCommand,
      },
      events: this.events.slice(0, 80),
      incidents: this.incidents.slice(0, 40).map((i) => this.formatIncident(i)),
      summary: this.summary(now),
      demoScenario: this.simulator ? { ...this.simulator.scenario } : null,
    };
  }
}
