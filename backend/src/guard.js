import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const iso = (ms) => new Date(ms).toISOString();
export const validId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(s);
export const types = { BUZZER_TEST: 'buzzerTest', RELAY_TEST: 'relayTest', OUTPUT_STOP: 'outputStop',
  VALVE_CLOSE: 'valve', ALARM_RESET: 'valve' };
const valve = (type) => ['VALVE_CLOSE', 'ALARM_RESET'].includes(type);
export function check(ok, status = 400, message = 'Permintaan tidak valid') {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const date = (s) =>
  typeof s === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(s) &&
  Number.isFinite(Date.parse(s));
const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const flag = (x) => typeof x === 'boolean';
const adc = (n) => n === null || (integer(n) && n <= 4095);
const channel = (c) =>
  c &&
  ['ready', 'warming', 'unknown', 'fault'].includes(c.health) &&
  adc(c.rawAdc) &&
  adc(c.thresholdAdc) &&
  (c.health === 'ready' ? flag(c.detected) && c.rawAdc != null : c.detected === null);
const causes = (a) =>
  Array.isArray(a) && new Set(a).size === a.length && a.every((x) => ['gas', 'flame'].includes(x));
const alarm = (a) =>
  a &&
  validId(a.incidentId) &&
  a.latched === true &&
  causes(a.causes) &&
  a.causes.length &&
  causes(a.activeTriggers) &&
  a.activeTriggers.every((x) => a.causes.includes(x)) &&
  (a.openedAt == null || date(a.openedAt));
const outputs = (o) =>
  o &&
  ['off', 'test', 'alarm', 'unknown'].includes(o.buzzer) &&
  (flag(o.relayEnergized) || o.relayEnergized === null) &&
  o.valvePosition === 'unknown';
const session = (a, b) => a && b && a.bootId === b.bootId && a.linkId === b.linkId;
const parse = (r) => r && JSON.parse(r.data);
export function validate(t, device) {
  check(t && t.schemaVersion === 1 && t.deviceId === device && validId(t.bootId) && validId(t.linkId));
}
function telemetry(t) {
  check(
    (t.storageFault === undefined || flag(t.storageFault)) &&
      (t.overflow === undefined || flag(t.overflow)),
  );
  check(
    integer(t.seq) && flag(t.clockSynced) && (t.clockSynced ? date(t.sampledAt) : t.sampledAt === null),
  );
  check(
    integer(t.uptimeMs) &&
      integer(t.configRevision) &&
      typeof t.firmwareVersion === 'string' &&
      t.firmwareVersion.length <= 50 &&
      (t.rssiDbm === null || Number.isInteger(t.rssiDbm)),
  );
  check(channel(t.gas) && adc(t.gas.baselineAdc) && channel(t.flame) && outputs(t.outputs));
  check(t.alarm === null || alarm(t.alarm));
  for (const k of ['gas', 'flame']) check(!!t[k].detected === !!t.alarm?.activeTriggers.includes(k));
  check(
    ['benchMode', 'benchArmed', 'relayTest', 'buzzerTest', 'outputStop', 'valveFeedback'].every((k) =>
      flag(t.capabilities?.[k]),
    ) && !t.capabilities.valveFeedback,
  );
}
export function blocked(t, type) {
  const c = t?.capabilities;
  if (!t?.clockSynced) return 'Jam perangkat belum sinkron';
  if (!c?.[types[type]]) return 'Kapabilitas belum diverifikasi';
  if (type === 'OUTPUT_STOP') return null;
  if (type === 'VALVE_CLOSE')
    return t.outputs.relayEnergized === false ? 'Katup sudah diperintahkan tutup' : null;
  if (type === 'ALARM_RESET') {
    if (t.gas.detected || t.flame.detected) return 'Gas atau api masih terdeteksi';
    return !t.alarm && t.outputs.relayEnergized ? 'Katup sudah diperintahkan buka' : null;
  }
  if (t.alarm) return 'Alarm masih terkunci';
  if (t.gas.health !== 'ready' || t.flame.health !== 'ready') return 'Sensor belum siap';
  if (!c.benchMode || !c.benchArmed) return 'Mode uji belum diaktifkan di alat';
  if (t.outputs.buzzer !== 'off' || t.outputs.relayEnergized !== false) return 'Keluaran belum siap';
  return null;
}
export class Guard {
  constructor({
    file = ':memory:',
    sim = true,
    location = 'Meja praktikum',
    now = Date.now,
    telegram = false,
    email = false,
  } = {}) {
    this.sim = sim;
    this.device = sim ? 'sim-01' : 'esp32-01';
    this.location = location;
    this.now = now;
    this.telegram = telegram;
    this.email = email;
    this.signal = () => {};
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS accounts(name TEXT PRIMARY KEY, role TEXT, hash TEXT);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, name TEXT REFERENCES accounts(name), csrf TEXT, expiry INTEGER);
      CREATE TABLE IF NOT EXISTS samples(at INTEGER, data TEXT, boot TEXT, seq INTEGER, PRIMARY KEY(boot,seq));
      CREATE INDEX IF NOT EXISTS samples_time ON samples(at);
      CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, at INTEGER, fingerprint TEXT);
      CREATE TABLE IF NOT EXISTS links(boot TEXT, link TEXT PRIMARY KEY, closed INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS incidents(id TEXT PRIMARY KEY, at INTEGER, data TEXT);
      CREATE TABLE IF NOT EXISTS events(id TEXT UNIQUE, at INTEGER, kind TEXT, ref TEXT, data TEXT);
      CREATE INDEX IF NOT EXISTS event_time ON events(at);
      CREATE INDEX IF NOT EXISTS event_ref ON events(ref);
      CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY, request TEXT UNIQUE, at INTEGER, status TEXT, data TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS single_pending ON commands(status) WHERE status='PENDING';
      CREATE TABLE IF NOT EXISTS subscriptions(id TEXT PRIMARY KEY, name TEXT REFERENCES accounts(name), endpoint TEXT UNIQUE, data TEXT);
      CREATE TABLE IF NOT EXISTS queue(id TEXT PRIMARY KEY, at INTEGER, target TEXT, data TEXT, status TEXT, tries INTEGER, next INTEGER);
      PRAGMA user_version=1;`);
    this.last = parse(this.one('SELECT data FROM samples ORDER BY rowid DESC LIMIT 1')) ?? null;
    this.active =
      parse(
        this.one(
          "SELECT data FROM incidents WHERE json_extract(data,'$.recoveredAt') IS NULL AND coalesce(json_extract(data,'$.historical'),0)=0 ORDER BY at DESC LIMIT 1",
        ),
      ) ?? null;
    this.online = false;
    this.link = null;
    this.pathReady = false;
    this.latest = parse(this.one('SELECT data FROM commands ORDER BY rowid DESC LIMIT 1')) ?? null;
    this.reconcile = !!this.latest;
    if (this.latest?.status === 'PENDING')
      this.finish(this.latest, 'TIMED_OUT', 'Backend dimulai ulang');
    this.purge();
  }
  run(sql, ...args) {
    return this.db.prepare(sql).run(...args);
  }
  one(sql, ...args) {
    return this.db.prepare(sql).get(...args);
  }
  all(sql, ...args) {
    return this.db.prepare(sql).all(...args);
  }
  tx(fn) {
    const previous = this.active;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (e) {
      this.db.exec('ROLLBACK');
      this.active = previous;
      throw e;
    }
  }
  purge() {
    const day = 86400000,
      past = this.now() - 30 * day;
    this.run('DELETE FROM sessions WHERE expiry<=?', this.now());
    this.run('DELETE FROM samples WHERE at<?', this.now() - 7 * day);
    for (const table of ['events', 'commands', 'queue', 'receipts'])
      this.run('DELETE FROM ' + table + ' WHERE at<?', past);
    this.run(
      "DELETE FROM incidents WHERE at<? AND json_extract(data,'$.recoveredAt') IS NOT NULL",
      past,
    );
  }
  event(kind, type, ref = null, extra = {}, eventId = randomUUID()) {
    const data = {
      ...extra,
      eventId,
      type,
      kind,
      ref,
      deviceId: this.device,
      receivedAt: iso(this.now()),
    };
    this.run(
      'INSERT OR IGNORE INTO events VALUES(?,?,?,?,?)',
      eventId,
      this.now(),
      kind,
      ref,
      JSON.stringify(data),
    );
  }
  enqueue(target, payload, id = randomUUID()) {
    this.run(
      "INSERT OR IGNORE INTO queue VALUES(?,?,?,?,'QUEUED',0,?)",
      id,
      this.now(),
      target,
      JSON.stringify(payload),
      this.now(),
    );
  }
  detectorNotice(title, body) {
    const id = randomUUID(), payload = { title: 'LPG Guard — ' + title,
      body: this.location + ' · ' + this.device + '\n' + body, tag: id, url: '/perangkat' };
    const targets = this.all('SELECT id FROM subscriptions').map(r => r.id);
    if (this.telegram) targets.push('telegram');
    if (this.email) targets.push('email');
    for (const target of targets) this.enqueue(target, payload, id + ':' + target);
  }
  transition(a, t, type, late = false, eventId) {
    let i = this.incident(a.incidentId);
    if (late && i) {
      if (i.historical) i.causes = [...new Set([...i.causes, ...a.causes])];
      if (i.historical && type === 'RECOVERED_LOCAL') {
        i.recoveredAt = t.sampledAt || iso(this.now());
        this.saveIncident(i);
      }
      if (i.historical) this.saveIncident(i);
      this.event('Alarm', type, a.incidentId, { late, alarm: a, sampledAt: t.sampledAt }, eventId);
      return;
    }
    const first = !i || i.historical;
    i ??= {
      incidentId: a.incidentId,
      deviceId: this.device,
      openedAt: a.openedAt || t.sampledAt || iso(this.now()),
      acknowledgedAt: null,
      acknowledgedBy: null,
      recoveredAt: null,
      causes: [],
      late,
    };
    if (!late && i.recoveredAt) return;
    const escalated = a.causes.some((c) => !i.causes.includes(c));
    Object.assign(i, {
      causes: [...new Set([...i.causes, ...a.causes])],
      activeTriggers: a.activeTriggers,
      estimatedTime: i.estimatedTime ?? !t.clockSynced,
    });
    if (first || escalated) Object.assign(i, { outputs: t.outputs, gas: t.gas, flame: t.flame });
    if (type === 'RECOVERED_LOCAL') i.recoveredAt = t.sampledAt || iso(this.now());
    i.historical = late;
    this.saveIncident(i);
    this.event(
      'Alarm',
      type,
      i.incidentId,
      { late, sampledAt: t.sampledAt, alarm: a, outputs: t.outputs, gas: t.gas, flame: t.flame },
      eventId,
    );
    if (!late) this.active = i.recoveredAt ? null : i;
    if (!late && !i.recoveredAt && (first || escalated)) {
      const title =
        (this.sim ? '[UJI] ' : t.firmwareVersion === 'bench-detector-1.0' ? '[PROTOTIPE] ' : '') +
        'LPG Guard · ' +
        (i.causes.length > 1
          ? 'BAHAYA: indikasi kebocoran gas dan api terdeteksi'
          : i.causes[0] === 'gas'
            ? 'PERINGATAN: indikasi kebocoran gas terdeteksi'
            : 'Api terdeteksi — BAHAYA');
      const reading = (c) => c?.health === 'ready' ? c.rawAdc + ' ADC' : 'belum valid';
      const text = [
        this.location + ' · ' + this.device,
        new Date(i.openedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) +
          ' WIB' + (i.estimatedTime ? ' (perkiraan)' : ''),
        'Gas ' + reading(t.gas) + ' · Api ' + reading(t.flame),
        this.sim ? 'Simulasi alarm. Buka detail insiden.' :
          'Alarm terkunci. Jauhi area dan cari bantuan dari tempat aman. Posisi katup belum terverifikasi.',
      ].join('\n');
      const payload = { title, body: text, tag: i.incidentId, url: '/riwayat/' + i.incidentId };
      const targets = this.all('SELECT id FROM subscriptions').map((r) => r.id);
      if (this.telegram) targets.push('telegram');
      if (this.email) targets.push('email');
      for (const target of targets)
        this.enqueue(target, payload, [i.incidentId, type, target].join(':'));
    }
  }
  saveIncident(i) {
    this.run(
      'INSERT INTO incidents VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
      i.incidentId,
      this.now(),
      JSON.stringify(i),
    );
  }
  incident(id) {
    return parse(this.one('SELECT data FROM incidents WHERE id=?', id));
  }
  command(id) {
    return parse(this.one('SELECT data FROM commands WHERE id=?', id));
  }
  ack(id, name) {
    const i = this.incident(id);
    check(i, 404, 'Insiden tidak ditemukan');
    if (!i.acknowledgedAt) {
      i.acknowledgedAt = iso(this.now());
      i.acknowledgedBy = name;
      this.tx(() => {
        this.saveIncident(i);
        this.event('Alarm', 'ACK', id, { name });
      });
      if (this.active?.incidentId === id) this.active = i;
      this.signal('incident.updated');
    }
    return i;
  }
  presence(p) {
    validate(p, this.device);
    check(['online', 'offline'].includes(p.status));
    const known = this.one('SELECT * FROM links WHERE link=?', p.linkId);
    if (known && (known.closed || known.boot !== p.bootId)) return false;
    if (p.status === 'offline') {
      if (!session(this.link, p)) return false;
      this.run('UPDATE links SET closed=1 WHERE link=?', p.linkId);
      this.link = null;
      this.disconnect();
    } else if (!session(this.link, p)) {
      if (this.link) this.run('UPDATE links SET closed=1 WHERE link=?', this.link.linkId);
      this.run('INSERT OR IGNORE INTO links(boot,link) VALUES(?,?)', p.bootId, p.linkId);
      this.link = p;
      this.online = false;
      this.signal('device.state');
    }
    return true;
  }
  disconnect() {
    if (this.online) {
      this.event('Perangkat', 'OFFLINE');
      if (this.last?.firmwareVersion === 'bench-detector-1.0')
        this.detectorNotice('ESP32 terputus', 'Data tidak diperbarui. Kondisi sensor tidak dapat dipastikan.');
    }
    this.online = false;
    this.signal('device.state');
  }
  ingest(p) {
    validate(p, this.device);
    telemetry(p);
    if (!session(this.link, p) || !this.pathReady) return false;
    if (p.clockSynced && Math.abs(Date.parse(p.sampledAt) - this.now()) > 6000) return false;
    if (this.one('SELECT 1 FROM samples WHERE boot=? AND seq>=? LIMIT 1', p.bootId, p.seq)) return false;
    const t = { ...p, receivedAt: iso(this.now()) },
      a = t.alarm,
      prev = this.active;
    if (a && this.incident(a.incidentId)?.recoveredAt) return false;
    let changed = false;
    this.tx(() => {
      this.run('INSERT INTO samples VALUES(?,?,?,?)', this.now(), JSON.stringify(t), t.bootId, t.seq);
      if (!this.online) this.event('Perangkat', 'ONLINE');
      if (this.last?.bootId !== t.bootId) this.event('Perangkat', 'BOOT', null, { bootId: t.bootId });
      for (const key of ['gas', 'flame'])
        if (this.last?.[key].health !== t[key].health) {
          this.event('Perangkat', 'SENSOR_' + t[key].health.toUpperCase(), null, { channel: key });
          if (t.firmwareVersion === 'bench-detector-1.0' && t[key].health === 'fault')
            this.detectorNotice('Gangguan sensor ' + (key === 'gas' ? 'gas' : 'api'),
              'Pembacaan tidak valid. Jangan menganggap kondisi aman; periksa sensor.');
        }
      if (t.firmwareVersion === 'bench-detector-1.0' && t.storageFault && !this.last?.storageFault)
        this.detectorNotice('Gangguan penyimpanan ESP32', 'Status alarm tidak dapat dipastikan tersimpan. Periksa alat.');
      if (prev && prev.incidentId !== a?.incidentId && !t.storageFault) {
        this.transition({ ...prev, activeTriggers: [] }, t, 'RECOVERED_LOCAL');
        changed = true;
      }
      if (a) {
        let type;
        if (a.incidentId !== prev?.incidentId) type = 'ALARM_STARTED';
        else if (a.causes.some((x) => !prev.causes.includes(x))) type = 'ALARM_CAUSE_ADDED';
        else if (a.activeTriggers.join() !== prev.activeTriggers.join())
          type = a.activeTriggers.length ? 'TRIGGER_CHANGED' : 'SIGNAL_CLEARED';
        if (type) {
          this.transition(a, t, type);
          changed = true;
        }
      }
    });
    this.last = t;
    this.online = true;
    if (this.latest?.status !== 'PENDING') this.reconcile = false;
    this.signal(changed ? 'incident.updated' : 'device.state');
    return true;
  }
  receiveEvent(e) {
    validate(e, this.device);
    check(
      validId(e.eventId) &&
        integer(e.seq) &&
        alarm(e.alarm) &&
        flag(e.clockSynced) &&
        (e.clockSynced ? date(e.sampledAt) : e.sampledAt === null) &&
        [
          'ALARM_STARTED',
          'ALARM_CAUSE_ADDED',
          'SIGNAL_CLEARED',
          'RECOVERED_LOCAL',
          'TRIGGER_CHANGED',
        ].includes(e.type),
    );
    const fingerprint = JSON.stringify([
      e.bootId,
      e.linkId,
      e.seq,
      e.type,
      e.alarm.incidentId,
      e.sampledAt,
      e.alarm.causes,
      e.alarm.activeTriggers,
    ]);
    const receipt = this.one('SELECT * FROM receipts WHERE id=?', e.eventId);
    if (receipt) check(receipt.fingerprint === fingerprint, 409, 'Isi event berubah');
    if (!receipt) {
      const current =
        session(this.link, e) &&
        (!session(this.last, e) || e.seq > this.last.seq) &&
        (!e.clockSynced || Math.abs(this.now() - Date.parse(e.sampledAt)) <= 6000) &&
        !e.replay;
      if (current && e.snapshot) {
        check(
          session(e.snapshot, e) &&
            e.snapshot.seq === e.seq &&
            (e.type === 'RECOVERED_LOCAL'
              ? !e.snapshot.alarm
              : e.snapshot.alarm?.incidentId === e.alarm.incidentId),
        );
        this.ingest(e.snapshot);
      }
      this.tx(() => {
        // One snapshot transition and its matching QoS 1 event share a timeline entry.
        const prior = this.all(
          'SELECT id,data FROM events WHERE ref=? AND kind=? ORDER BY rowid DESC LIMIT 24',
          e.alarm.incidentId,
          'Alarm',
        ).find((row) => {
          const v = parse(row);
          return (
            !v.firmwareEventId &&
            v.type === e.type &&
            !v.late &&
            JSON.stringify(v.alarm?.activeTriggers) === JSON.stringify(e.alarm.activeTriggers)
          );
        });
        if (prior) {
          const v = parse(prior);
          this.run(
            'UPDATE events SET data=? WHERE id=?',
            JSON.stringify({ ...v, firmwareEventId: e.eventId, originAt: e.sampledAt }),
            prior.id,
          );
        } else this.transition(e.alarm, e, e.type, true, e.eventId);
        this.run('INSERT INTO receipts VALUES(?,?,?)', e.eventId, this.now(), fingerprint);
      });
      this.signal('incident.updated');
    }
    return {
      schemaVersion: 1,
      deviceId: this.device,
      eventId: e.eventId,
      bootId: e.bootId,
      linkId: e.linkId,
    };
  }
  age() {
    return this.last ? Math.max(0, this.now() - Date.parse(this.last.receivedAt)) : Infinity;
  }
  reason(type) {
    if (!this.pathReady || !this.online || this.age() >= 6000 || !session(this.last, this.link))
      return 'Data perangkat tidak terkini';
    if (this.latest?.status === 'PENDING') return 'Menunggu konfirmasi';
    if (this.reconcile) return 'Menunggu telemetri baru';
    if (this.last.clockSynced && Math.abs(this.now() - Date.parse(this.last.sampledAt)) >= 6000)
      return 'Jam atau sampel tidak terkini';
    if (this.last.storageFault && type !== 'OUTPUT_STOP' && !valve(type)) return 'Penyimpanan perangkat bermasalah';
    if (this.active && type !== 'OUTPUT_STOP' && !valve(type)) return 'Alarm masih terkunci';
    return blocked(this.last, type);
  }
  submit({ requestId, type }, name) {
    check(validId(requestId) && typeof type === 'string' && Object.hasOwn(types, type));
    const old = parse(this.one('SELECT data FROM commands WHERE request=?', requestId));
    if (old) {
      check(old.name === name && old.type === type, 409, 'ID permintaan sudah digunakan');
      return old;
    }
    const reason = this.reason(type);
    if (reason) {
      this.event('Kontrol', 'BLOCKED', null, { name, typeRequested: type, reason, requestId });
      check(false, this.latest?.status === 'PENDING' ? 409 : 503, reason);
    }
    const now = this.now();
    const wire = {
      schemaVersion: 1,
      commandId: randomUUID(),
      deviceId: this.device,
      targetBootId: this.last.bootId,
      targetLinkId: this.last.linkId,
      type,
      issuedAt: iso(now),
      expiresAt: iso(now + 5000),
    };
    const cmd = { ...wire, name, requestId, status: 'PENDING' };
    this.tx(() => {
      this.run(
        'INSERT INTO commands VALUES(?,?,?,?,?)',
        cmd.commandId,
        requestId,
        now,
        cmd.status,
        JSON.stringify(cmd),
      );
      this.event('Kontrol', 'PENDING', cmd.commandId, { name, action: type });
    });
    this.latest = cmd;
    this.signal('command.updated');
    try {
      this.send(wire);
    } catch {
      this.finish(cmd, 'TIMED_OUT', 'Jalur pengiriman putus');
    }
    return cmd;
  }
  result(r) {
    validate(r, this.device);
    check(
      validId(r.commandId) &&
        ['APPLIED', 'REJECTED'].includes(r.status) &&
        outputs(r.outputs) &&
        validId(r.reason),
    );
    const cmd = this.command(r.commandId);
    if (
      !cmd ||
      !['PENDING', 'TIMED_OUT'].includes(cmd.status) ||
      cmd.targetBootId !== r.bootId ||
      cmd.targetLinkId !== r.linkId
    )
      return false;
    if (cmd.status === 'PENDING' && this.now() >= Date.parse(cmd.issuedAt) + 7000)
      this.finish(cmd, 'TIMED_OUT', 'Tidak ada respons');
    this.finish(cmd, r.status, r.reason, r.outputs);
    return true;
  }
  finish(cmd, status, reason, outputs) {
    const late = cmd.status === 'TIMED_OUT';
    Object.assign(cmd, { status, reason, outputs, late, updatedAt: iso(this.now()) });
    if (status === 'TIMED_OUT') cmd.timedOutAt = cmd.updatedAt;
    this.tx(() => {
      this.run(
        'UPDATE commands SET status=?,data=? WHERE id=?',
        status,
        JSON.stringify(cmd),
        cmd.commandId,
      );
      this.event('Kontrol', status, cmd.commandId, {
        name: cmd.name,
        action: cmd.type,
        reason,
        outputs,
        late,
      });
    });
    if (this.latest?.commandId === cmd.commandId) {
      this.latest = cmd;
      this.reconcile = true;
    }
    this.signal('command.updated');
  }
  tick() {
    if (this.online && this.age() >= 15000) this.disconnect();
    if (this.latest?.status === 'PENDING' && this.now() >= Date.parse(this.latest.issuedAt) + 7000)
      this.finish(this.latest, 'TIMED_OUT', 'Tidak ada respons selama 7 detik');
  }
  // One minute of verified channel samples for the dashboard sparklines.
  traces() {
    if (this.traceSample !== this.last || !this.traceData) {
      this.traceSample = this.last;
      this.traceData = this.samples('1m').map(p => [
        Date.parse(p.at), p.value, p.flame, p.gap, p.flameGap,
      ]);
    }
    return this.traceData;
  }
  snapshot() {
    return {
      schemaVersion: 1,
      deviceId: this.device,
      location: this.location,
      source: this.sim ? 'Simulasi' : 'ESP32',
      serverTime: iso(this.now()),
      online: this.online && this.age() < 15000,
      stale: this.age() >= 6000,
      telemetry: this.last,
      traces: this.traces(),
      incident: this.active,
      command: this.latest,
      controls: Object.fromEntries(Object.keys(types).map((k) => [k, this.reason(k)])),
      recent: this.events({ limit: 3 }).items,
      alerts: this.all(
        "SELECT data FROM incidents WHERE json_extract(data,'$.acknowledgedAt') IS NULL ORDER BY at DESC LIMIT 20",
      ).map(parse),
    };
  }
  events({ cursor, kind, day, limit = 30 } = {}) {
    check(!kind || ['Alarm', 'Perangkat', 'Kontrol'].includes(kind));
    check(!cursor || /^\d{1,15}$/.test(cursor));
    const since = day ? Date.parse(day + 'T00:00:00+07:00') : 0;
    check(
      !day ||
        (/^\d{4}-\d\d-\d\d$/.test(day) &&
          Number.isFinite(since) &&
          iso(since + 7 * 3600000).startsWith(day)),
    );
    const rows = this.all(
      'SELECT rowid,data FROM events WHERE rowid<? AND (? IS NULL OR kind=?) AND at>=? AND at<? ORDER BY rowid DESC LIMIT ?',
      cursor ? Number(cursor) : Number.MAX_SAFE_INTEGER,
      kind || null,
      kind || null,
      since,
      day ? since + 86400000 : Number.MAX_SAFE_INTEGER,
      limit + 1,
    );
    return {
      items: rows.slice(0, limit).map(parse),
      cursor: rows.length > limit ? String(rows[limit - 1].rowid) : null,
    };
  }
  samples(range) {
    check(['1m', '5m', '15m'].includes(range));
    const rows = this.all(
      'SELECT data FROM samples WHERE at>=? ORDER BY at,rowid',
      this.now() - parseInt(range) * 60000,
    ).map(parse);
    let last;
    return rows.map((t) => {
      const discontinuity =
        !last ||
        !session(last, t) ||
        last.configRevision !== t.configRevision ||
        Date.parse(t.receivedAt) - Date.parse(last.receivedAt) > 4500;
      const broken = (key) => discontinuity || last[key].health !== 'ready' || t[key].health !== 'ready';
      const gap = broken('gas'), flameGap = broken('flame');
      last = t;
      return {
        at: t.receivedAt,
        sampledAt: t.sampledAt,
        configRevision: t.configRevision,
        gap,
        value: t.gas.health === 'ready' ? t.gas.rawAdc : null,
        health: t.gas.health,
        threshold: t.gas.thresholdAdc,
        baseline: t.gas.baselineAdc,
        detected: t.gas.detected,
        flameGap,
        flame: t.flame.health === 'ready' ? t.flame.rawAdc : null,
        flameDetected: t.flame.detected,
        flameThreshold: t.flame.thresholdAdc,
      };
    });
  }
}
