#pragma once
// Single owner of sensor state, latches and outputs: Arduino loop task.
using namespace cfg;
constexpr bool RELAY_OK = PINS_VERIFIED && RELAY_VERIFIED;
constexpr bool BUZZER_OK = PINS_VERIFIED && PASSIVE_BUZZER_VERIFIED;
constexpr bool BENCH = BENCH_VERIFIED && PINS_VERIFIED && STABLE_MS > 0;
constexpr int OFF_LEVEL = ACTIVE_LOW ? HIGH : LOW;
constexpr uint8_t GAS_BIT = 1, FIRE_BIT = 2;
int64_t monoMs() { return esp_timer_get_time() / 1000; }
int64_t utcMs() {
  timeval tv{};
  gettimeofday(&tv, nullptr);
  return int64_t(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
}
bool synced() { return utcMs() > 1700000000000LL; }
String stamp(int64_t ms) {
  if (!ms)
    return "";
  time_t t = ms / 1000;
  tm u{};
  gmtime_r(&t, &u);
  char buf[32];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%S", &u);
  snprintf(buf + 19, 13, ".%03dZ", int(ms % 1000));
  return String(buf);
}
int64_t parseTime(const char *s) {
  if (!s || strlen(s) != 24)
    return 0;
  tm u{};
  int frac;
  if (sscanf(s, "%4d-%2d-%2dT%2d:%2d:%2d.%3dZ", &u.tm_year, &u.tm_mon,
             &u.tm_mday, &u.tm_hour, &u.tm_min, &u.tm_sec, &frac) != 7)
    return 0;
  u.tm_year -= 1900;
  u.tm_mon--;
  int64_t n = int64_t(mktime(&u)) * 1000 + frac;
  return stamp(n) == s ? n : 0;
}
void makeId(char *dest) {
  snprintf(dest, 33, "%08lx%08lx%08lx%08lx", (unsigned long)esp_random(),
           (unsigned long)esp_random(), (unsigned long)esp_random(),
           (unsigned long)esp_random());
}
struct Channel {
  int pin, limit, hyst, warm;
  bool rising;
  int raw = -1, count = 0;
  bool detected = false, ready = false, warming = false;
  void read() {
    const bool configured =
        PINS_VERIFIED && warm >= 0 && limit > 0 && limit < 4095 && hyst > 0 &&
        limit - hyst > 0 && limit + hyst < 4095 && MIN_SAMPLES > 0 &&
        MIN_SAMPLES <= 200 && (!rising || (BASELINE > 0 && GAS_DELTA > 0));
    raw = PINS_VERIFIED ? analogRead(pin) : -1;
    warming = configured && monoMs() < warm;
    ready = configured && !warming && raw > 0 && raw < 4095;
    if (!ready) {
      count = 0;
      detected = false;
      return;
    }
    bool wants = rising ? (detected ? raw > limit - hyst : raw > limit)
                        : (detected ? raw < limit + hyst : raw < limit);
    if (wants == detected)
      count = 0;
    else if (++count >= MIN_SAMPLES) {
      detected = wants;
      count = 0;
    }
  }
  void write(JsonObject o) {
    o["health"] = ready ? "ready" : warming ? "warming" : "fault";
    if (raw >= 0 && raw <= 4095)
      o["rawAdc"] = raw;
    else
      o["rawAdc"] = nullptr;
    if (limit > 0 && limit < 4095)
      o["thresholdAdc"] = limit;
    else
      o["thresholdAdc"] = nullptr;
    if (ready)
      o["detected"] = detected;
    else
      o["detected"] = nullptr;
    if (rising) {
      if (BASELINE > 0 && BASELINE < 4095)
        o["baselineAdc"] = BASELINE;
      else
        o["baselineAdc"] = nullptr;
    }
  }
};
Channel gas{GAS, BASELINE + GAS_DELTA, GAS_HYST, GAS_WARM_MS, true};
Channel flame{FLAME, FLAME_LIMIT, FLAME_HYST, FLAME_WARM_MS, false};
struct Incident {
  char id[33];
  int64_t opened;
  uint8_t causes, active;
};
struct Event {
  char id[33], boot[33], link[33], type[28];
  Incident alarm;
  int64_t at;
  uint32_t seq;
};
struct Record {
  uint32_t version = 1;
  Incident alarm{};
  Event pending[8]{};
  uint8_t count = 0;
  bool overflow = false;
};
Record saved;
Preferences prefs;
bool storageFault = false, armed = false, dirty = true;
bool alarmOn() { return saved.alarm.causes != 0; }
bool healthy() { return gas.ready && flame.ready && !storageFault; }
char boot[33], linkId[33] = "offline";
uint32_t seq = 0;
int64_t lastEvent = -5000, nextSample = 0, nextReport = 0, stableSince = 0;
std::atomic<uint32_t> heartbeat{0};
struct Incoming {
  char topic[20];
  char body[768];
};
struct Packet {
  char body[1820];
};
QueueHandle_t incoming = nullptr, telemetry = nullptr, events = nullptr,
              results = nullptr;
enum Test { NONE, BEEP, PULSE };
Test running = NONE;
int64_t endTest = 0;
bool onlineNow() {
  const uint32_t last = heartbeat.load();
  return last > 0 && uint32_t(millis() - last) < 5000;
}
void outputs() {
  static int previous = -1;
  if (RELAY_OK)
    digitalWrite(RELAY, running == PULSE && !alarmOn() && healthy()
                            ? (1 - OFF_LEVEL)
                            : OFF_LEVEL);
  int hz = alarmOn()         ? ((saved.alarm.causes & FIRE_BIT) ? 2600 : 1900)
           : running == BEEP ? 1600
                             : 0;
  if (BUZZER_OK && hz != previous) {
    if (hz)
      tone(BUZZER, hz);
    else
      noTone(BUZZER);
    previous = hz;
  }
}
void stopBench() {
  armed = false;
  running = NONE;
  outputs();
  dirty = true;
}
void persist() {
  if (!storageFault &&
      prefs.putBytes("state", &saved, sizeof(saved)) != sizeof(saved)) {
    storageFault = true;
    stopBench();
  }
}
void initializeLocal() {
  if (RELAY_OK) {
    digitalWrite(RELAY, OFF_LEVEL);
    pinMode(RELAY, OUTPUT);
    digitalWrite(RELAY, OFF_LEVEL);
  }
  if (BUZZER_OK) {
    pinMode(BUZZER, OUTPUT);
    digitalWrite(BUZZER, LOW);
  }
  if (PINS_VERIFIED)
    analogReadResolution(12);
  makeId(boot);
  storageFault = !prefs.begin("guard-v1", false);
  if (!storageFault && prefs.isKey("state")) {
    Record copy;
    if (prefs.getBytes("state", &copy, sizeof(copy)) == sizeof(copy) &&
        copy.version == 1 && copy.count <= 8 && copy.alarm.causes <= 3)
      saved = copy;
    else
      storageFault = true;
  }
  outputs();
}
void logTransition(const char *type, Incident alarm) {
  if (saved.count == 8) {
    saved.overflow = true;
    memmove(saved.pending, saved.pending + 1, 7 * sizeof(Event));
    saved.count = 7;
  }
  Event &e = saved.pending[saved.count++];
  e = {};
  makeId(e.id);
  strlcpy(e.boot, boot, sizeof(e.boot));
  strlcpy(e.link, linkId, sizeof(e.link));
  strlcpy(e.type, type, sizeof(e.type));
  e.alarm = alarm;
  e.seq = ++seq;
  e.at = synced() ? utcMs() : 0;
  lastEvent = -5000;
  dirty = true;
  persist();
}
void sample() {
  const bool oldGas = gas.ready, oldFire = flame.ready;
  gas.read();
  flame.read();
  if (oldGas != gas.ready || oldFire != flame.ready)
    dirty = true;
  const uint8_t active =
      (gas.detected ? GAS_BIT : 0) | (flame.detected ? FIRE_BIT : 0);
  if (!healthy() || active || gas.count || flame.count)
    stableSince = 0;
  else if (!stableSince)
    stableSince = monoMs();
  if ((!healthy() || active) && (armed || running != NONE))
    stopBench();
  auto &a = saved.alarm;
  if (active != a.active) {
    const bool first = !alarmOn(), added = (active & ~a.causes) != 0;
    if (first) {
      makeId(a.id);
      a.opened = synced() ? utcMs() : 0;
    }
    a.active = active;
    a.causes |= active;
    // Apply local alarm before NVS and networking.
    stopBench();
    logTransition(first     ? "ALARM_STARTED"
                  : added   ? "ALARM_CAUSE_ADDED"
                  : !active ? "SIGNAL_CLEARED"
                            : "TRIGGER_CHANGED",
                  a);
  }
}
#include "wifi_setup.h"
void localConsole() {
  static char line[272];
  static bool dropped = false;
  static unsigned used = 0;
  for (int j = 0; j < 24 && Serial.available(); j++) {
    char c = Serial.read();
    if (c == '\r')
      continue;
    if (c != '\n') {
      if (used < sizeof(line) - 1)
        line[used++] = c;
      else dropped = true;
      if (c == 0) dropped = true;
      continue;
    }
    line[used] = 0;
    used = 0;
    if (dropped || !strncmp(line, "LPG1 ", 5)) {
      if (!dropped) wifiCommand(line);
      memset(line, 0, sizeof(line));
      dropped = false;
      continue;
    }
    if (!BENCH || !healthy() || !stableSince ||
        monoMs() - stableSince < STABLE_MS)
      continue;
    if (!strcmp(line, "CHECKED_LOCAL") && alarmOn() && !saved.alarm.active) {
      Incident done = saved.alarm;
      saved.alarm = {};
      stopBench();
      logTransition("RECOVERED_LOCAL", done);
    } else if (!strcmp(line, "ARM_BENCH") && !alarmOn() && !updatingWifi.load() && onlineNow() &&
               synced()) {
      armed = true;
      dirty = true;
    }
  }
}
void baseFields(JsonDocument &j) {
  j["schemaVersion"] = 1;
  j["deviceId"] = DEVICE;
  j["bootId"] = boot;
  j["linkId"] = linkId;
}
void writeAlarm(JsonObject a, const Incident &incident) {
  a["incidentId"] = incident.id;
  a["latched"] = true;
  if (incident.opened)
    a["openedAt"] = stamp(incident.opened);
  auto causes = a["causes"].to<JsonArray>(),
       active = a["activeTriggers"].to<JsonArray>();
  if (incident.causes & 1)
    causes.add("gas");
  if (incident.causes & 2)
    causes.add("flame");
  if (incident.active & 1)
    active.add("gas");
  if (incident.active & 2)
    active.add("flame");
}
void writeOutput(JsonObject o) {
  o["buzzer"] = !BUZZER_OK        ? "unknown"
                : alarmOn()       ? "alarm"
                : running == BEEP ? "test"
                                  : "off";
  if (RELAY_OK)
    o["relayEnergized"] = running == PULSE;
  else
    o["relayEnergized"] = nullptr;
  o["valvePosition"] = "unknown";
}
void queueJson(QueueHandle_t q, JsonDocument &j, bool replace) {
  Packet p{};
  if (!q || j.overflowed() || measureJson(j) >= sizeof(p.body))
    return;
  serializeJson(j, p.body, sizeof(p.body));
  if (replace)
    xQueueOverwrite(q, &p);
  else
    xQueueSend(q, &p, 0);
}
void buildReport(JsonDocument &j, uint32_t sampleSeq) {
  baseFields(j);
  j["seq"] = sampleSeq;
  j["clockSynced"] = synced();
  if (synced())
    j["sampledAt"] = stamp(utcMs());
  else
    j["sampledAt"] = nullptr;
  j["uptimeMs"] = monoMs();
  j["firmwareVersion"] = "bench-1.1";
  j["configRevision"] = REVISION;
  j["rssiDbm"] = WiFi.RSSI();
  j["storageFault"] = storageFault;
  j["overflow"] = saved.overflow;
  gas.write(j["gas"].to<JsonObject>());
  flame.write(j["flame"].to<JsonObject>());
  if (alarmOn())
    writeAlarm(j["alarm"].to<JsonObject>(), saved.alarm);
  else
    j["alarm"] = nullptr;
  writeOutput(j["outputs"].to<JsonObject>());
  auto c = j["capabilities"].to<JsonObject>();
  c["benchMode"] = BENCH;
  c["benchArmed"] = armed;
  c["buzzerTest"] = BUZZER_OK;
  c["relayTest"] = RELAY_OK;
  c["outputStop"] = RELAY_OK || BUZZER_OK;
  c["valveFeedback"] = false;
}

void report() {
  JsonDocument j;
  buildReport(j, ++seq);
  queueJson(telemetry, j, true);
}
void replay() {
  const auto &e = saved.pending[0];
  JsonDocument j;
  baseFields(j);
  j["bootId"] = e.boot;
  j["linkId"] = e.link;
  j["eventId"] = e.id;
  j["type"] = e.type;
  j["seq"] = e.seq;
  // Include a full frame only for the current transition on this connection.
  // A receipt can arrive even if the separate QoS 0 frame was lost.
  bool current = !strcmp(e.boot, boot) && !strcmp(e.link, linkId) &&
                 !strcmp(e.alarm.id, saved.alarm.id) &&
                 e.alarm.causes == saved.alarm.causes &&
                 e.alarm.active == saved.alarm.active && e.at > 0 &&
                 utcMs() >= e.at && utcMs() - e.at < 5000;
  j["replay"] = !current;
  if (current) {
    JsonDocument frame;
    buildReport(frame, e.seq);
    j["snapshot"].set(frame.as<JsonObject>());
  }
  j["clockSynced"] = e.at > 0;
  if (e.at)
    j["sampledAt"] = stamp(e.at);
  else
    j["sampledAt"] = nullptr;
  writeAlarm(j["alarm"].to<JsonObject>(), e.alarm);
  queueJson(events, j, true);
}
struct Cached {
  char id[81];
  int64_t until;
  Packet packet;
};
Cached cache[8]{};
int64_t busyUntil = 0;
void command(JsonDocument &j) {
  const char *id = j["commandId"] | "";
  if (!*id || strlen(id) > 80 ||
      strspn(
          id,
          "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_") !=
          strlen(id))
    return;
  if (j["targetBootId"] != boot || j["targetLinkId"] != linkId)
    return;
  Cached *slot = nullptr;
  for (auto &entry : cache) {
    if (entry.until > monoMs() && !strcmp(entry.id, id)) {
      xQueueSend(results, &entry.packet, 0);
      return;
    }
    if (entry.until <= monoMs())
      slot = &entry;
  }
  const int64_t sent = parseTime(j["issuedAt"] | ""),
                expires = parseTime(j["expiresAt"] | ""), now = utcMs();
  const bool stop = j["type"] == "OUTPUT_STOP",
             beep = j["type"] == "BUZZER_TEST",
             relay = j["type"] == "RELAY_TEST";
  const char *why = nullptr;
  if (!onlineNow() || !synced() || sent <= 0 || expires - sent != 5000 ||
      now < sent || now >= expires)
    why = "EXPIRED";
  else if (!slot || monoMs() < busyUntil) {
    busyUntil = monoMs() + 5000;
    why = "BUSY";
  } else if (stop && (RELAY_OK || BUZZER_OK))
    stopBench();
  else if (!((beep && BUZZER_OK) || (relay && RELAY_OK)) || !BENCH || !armed ||
           !healthy() || alarmOn() || running != NONE || gas.count ||
           flame.count)
    why = "INTERLOCK";
  else {
    running = beep ? BEEP : PULSE;
    // Reserve a scheduling margin inside the maximum bench pulse.
    endTest = monoMs() + (beep ? 1950 : 950);
    outputs();
  }
  JsonDocument result;
  baseFields(result);
  result["commandId"] = id;
  result["status"] = why ? "REJECTED" : "APPLIED";
  result["reason"] = why ? why : "OK";
  writeOutput(result["outputs"].to<JsonObject>());
  if (slot) {
    strlcpy(slot->id, id, sizeof(slot->id));
    slot->until = monoMs() + 7000;
    serializeJson(result, slot->packet.body, sizeof(slot->packet.body));
  }
  queueJson(results, result, false);
  dirty = true;
}
void handleInbox() {
  Incoming p;
  if (!incoming || !xQueueReceive(incoming, &p, 0))
    return;
  if (!strcmp(p.topic, "link")) {
    stopBench();
    strlcpy(linkId, p.body, sizeof(linkId));
    lastEvent = -5000;
    return;
  }
  JsonDocument j;
  if (deserializeJson(j, p.body) || j["schemaVersion"] != 1 ||
      j["deviceId"] != DEVICE)
    return;
  if (!strcmp(p.topic, "commands"))
    command(j);
  else if (saved.count && !strcmp(p.topic, "event-receipt")) {
    const Event &e = saved.pending[0];
    if (j["eventId"] == e.id && j["bootId"] == e.boot &&
        j["linkId"] == e.link) {
      --saved.count;
      memmove(saved.pending, saved.pending + 1, sizeof(Event) * saved.count);
      persist();
      lastEvent = -5000;
    }
  }
}
void localStep() {
  const int64_t now = monoMs();
  if (running != NONE && now >= endTest) {
    running = NONE;
    outputs();
    dirty = true;
  }
  if ((armed || running != NONE) && (!onlineNow() || !synced()))
    stopBench();
  if (now >= nextSample) {
    nextSample = now + 50;
    sample();
  }
  handleInbox();
  localConsole();
  if (dirty || now >= nextReport) {
    nextReport = now + 2000;
    dirty = false;
    Serial.printf("gas=%d api=%d latch=%u arm=%d fault=%d\n", gas.raw,
                  flame.raw, saved.alarm.causes, armed, storageFault);
    if (onlineNow())
      report();
  }
  if (onlineNow() && saved.count && now - lastEvent >= 3000) {
    lastEvent = now;
    replay();
  }
}
