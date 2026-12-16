#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <atomic>
#include <time.h>
#include "detector_logic.h"
#if __has_include("private.h")
#include "private.h"
#else
#include "config.example.h"
#endif

constexpr char SERVER_URL[] = "https://lpg-guard.onrender.com";
constexpr char ID_ALAT[] = "esp32-01";
constexpr int PIN_GAS = 34, PIN_FLAME = 32, PIN_BUZZER = 25, PIN_RELAY = 27;
constexpr int RELAY_OFF = HIGH;
constexpr unsigned long WARMUP_MS = 60000, INTERVAL_MS = 2000;
extern const char ROOT_CA[];

struct Sample {
  int gas, flame, baseline;
  detector::Health gasHealth, flameHealth;
  bool gasActive, flameActive, gasAlarm, flameAlarm, storageFault, localReset;
  bool gasOnlyBench, buzzerReady, buzzerMuted, buzzerOn;
};
struct Saved {
  uint32_t magic = 0x4c504731;
  int baseline = -1;
  bool flameVerified = false;
  uint8_t mask = 0;
  bool reset = false;
};
Saved saved{};
Preferences detectorStore;
bool storageFault = false;
detector::Channel gasChannel, fireChannel;
uint32_t safeSince = 0, bootAt = 0;
bool readyForCalibration = false;
struct StationConfig { char name[33], pass[64]; };
struct Provision { StationConfig network; char nonce[33]; };
portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
Sample latest{};
bool sampled = false;
std::atomic<uint32_t> lastPost{0};
std::atomic<uint32_t> silenceRequestedAt{0};
bool buzzerMuted = false;
std::atomic<bool> provisioning{false};
QueueHandle_t wifiQueue;
char nonce[33]{};
uint32_t nonceAt = 0, usbAt = 0, reportAt = 0, lastPrint = 0;
bool usb = false, beep = false, relay = false;

#ifndef LPG_GAS_ONLY_BENCH
#define LPG_GAS_ONLY_BENCH 0
#endif

bool flameReadyForReset() {
  return fireChannel.health == detector::READY ||
    (DETECTOR_BENCH_ENABLED && LPG_GAS_ONLY_BENCH && !saved.flameVerified && !(saved.mask & 2));
}

void stopOutputs() {
  noTone(PIN_BUZZER);
  digitalWrite(PIN_BUZZER, LOW);
  // Relay always de-energized; this sketch is an isolated detector, not valve control.
  digitalWrite(PIN_RELAY, RELAY_OFF);
  beep = relay = false;
}
bool persist() {
  if (storageFault) return false;
  if (detectorStore.putBytes("state", &saved, sizeof(saved)) != sizeof(saved)) {
    storageFault = true; return false;
  }
  return true;
}
void outputs() {
  const bool alarm = saved.mask != 0 && !buzzerMuted;
  static int lastHz = -1;
  const uint32_t phase = millis() % 1000;
  const uint32_t sweep = phase < 500 ? phase : 1000 - phase;
  const int baseHz = (saved.mask & 2) ? 2600 : 1700;
  const int step = (saved.mask & 2) ? 3 : 2;
  const int hz = alarm ? baseHz + int(sweep * step) : 0;
  if (hz != lastHz) {
    if (hz) tone(PIN_BUZZER, hz);
    else { noTone(PIN_BUZZER); digitalWrite(PIN_BUZZER, LOW); }
    lastHz = hz;
  }
  beep = alarm;
  digitalWrite(PIN_RELAY, RELAY_OFF);
}
int average(int pin) {
  unsigned long total = 0;
  for (int i = 0; i < 12; ++i) {
    total += analogRead(pin);
    delay(2);
  }
  return total / 12;
}

const char* boolJson(bool b) { return b ? "true" : "false"; }
void encode(char* out, size_t size, const Sample& s) {
  const bool warm = s.gasHealth == detector::WARMING;
  const int rise = s.baseline < 0 ? 0 : s.gas - s.baseline;
  snprintf(out, size,
    "{\"detectorV1\":true,\"gas\":%d,\"api\":%d,\"naik\":%d,\"margin\":%d,\"batasApi\":%d,"
    "\"adaGas\":%s,\"adaApi\":%s,\"alarmGas\":%s,\"alarmApi\":%s,"
    "\"valveTutup\":true,\"pemanasan\":%s,\"ack\":-1,\"berhasil\":false,"
    "\"gasHealth\":\"%s\",\"flameHealth\":\"%s\",\"storageFault\":%s,\"localReset\":%s,\"buzzerOn\":%s,"
    "\"gasOnlyBench\":%s,\"benchBuzzerReady\":%s,\"benchBuzzerMuted\":%s}",
    s.gas, s.flame, rise, detector::GAS_MARGIN, detector::FLAME_LIMIT,
    boolJson(s.gasActive), boolJson(s.flameActive), boolJson(s.gasAlarm), boolJson(s.flameAlarm),
    boolJson(warm), detector::name(s.gasHealth), detector::name(s.flameHealth),
    boolJson(s.storageFault), boolJson(s.localReset), boolJson(s.buzzerOn),
    boolJson(s.gasOnlyBench), boolJson(s.buzzerReady), boolJson(s.buzzerMuted));
}
bool decode(const char* hex, char* out, size_t capacity, size_t minimum) {
  size_t n = strlen(hex);
  if (n % 2 || n / 2 < minimum || n / 2 >= capacity) return false;
  for (size_t i = 0; i < n; i += 2) {
    if (!isxdigit((unsigned char)hex[i]) || !isxdigit((unsigned char)hex[i+1])) return false;
    char pair[] = {hex[i], hex[i+1], 0};
    int v = strtol(pair, nullptr, 16);
    if (v < 32 || v == 127) return false;
    out[i / 2] = char(v);
  }
  out[n / 2] = 0;
  return true;
}

void serialLine(char* line) {
  if (!strcmp(line, "LPG1 USB")) {
    usb = true;
    usbAt = millis();
    return;
  }
  if (!strcmp(line, "LPG1 HELLO")) {
    if (provisioning.load() || beep || relay) { Serial.println("LPG1 BUSY"); return; }
    snprintf(nonce, sizeof(nonce), "%08lx%08lx%08lx%08lx",
      (unsigned long)esp_random(), (unsigned long)esp_random(),
      (unsigned long)esp_random(), (unsigned long)esp_random());
    nonceAt = millis();
    Serial.printf("LPG1 READY %s %s\n", ID_ALAT, nonce);
    return;
  }
  if (!strncmp(line, "LPG1 SET ", 9)) {
    if (!nonce[0] || millis() - nonceAt > 10000 || provisioning.load()) return;
    char* ctx = nullptr;
    char* challenge = strtok_r(line + 9, " ", &ctx);
    char* name = strtok_r(nullptr, " ", &ctx);
    char* pass = strtok_r(nullptr, " ", &ctx);
    Provision p{};
    if (!challenge || strcmp(challenge, nonce) || !name || !pass || strtok_r(nullptr, " ", &ctx)
      || !decode(name, p.network.name, sizeof(p.network.name), 1)
      || !decode(pass, p.network.pass, sizeof(p.network.pass), 8)) {
      Serial.println("LPG1 INVALID");
      return;
    }
    strlcpy(p.nonce, nonce, sizeof(p.nonce));
    nonce[0] = 0;
    provisioning.store(true);
    if (xQueueSend(wifiQueue, &p, 0) != pdTRUE) {
      provisioning.store(false);
      Serial.println("LPG1 BUSY");
    }
    memset(&p, 0, sizeof(p));
    return;
  }
  if (!DETECTOR_BENCH_ENABLED) { Serial.println("DETECT: bench not enabled"); return; }
  if (!strcmp(line, "DETECT CAL GAS")) {
    if (!readyForCalibration || saved.mask || storageFault || !gasChannel.stable() ||
        gasChannel.value <= 0 || gasChannel.value >= 4095 - detector::GAS_MARGIN - detector::HYST) {
      Serial.println("DETECT CAL GAS REJECTED: wait for stable verified clean-air reference"); return;
    }
    saved.baseline = gasChannel.value; saved.reset = false;
    Serial.println(persist() ? "DETECT CAL GAS SAVED" : "DETECT STORAGE FAULT");
  } else if (!strcmp(line, "DETECT CAL API")) {
    if (!readyForCalibration || saved.mask || storageFault || !fireChannel.stable() ||
        fireChannel.value <= detector::FLAME_LIMIT + detector::HYST || fireChannel.value >= 4095) {
      Serial.println("DETECT CAL API REJECTED: inspect sensor voltage and idle reference"); return;
    }
    saved.flameVerified = true; saved.reset = false;
    Serial.println(persist() ? "DETECT CAL API SAVED" : "DETECT STORAGE FAULT");
  } else if (!strcmp(line, "DETECT RESET")) {
    if (!safeSince || uint32_t(millis() - safeSince) < 5000 || gasChannel.health != detector::READY ||
        !flameReadyForReset() || gasChannel.active || fireChannel.active || storageFault) {
      Serial.println("DETECT RESET REJECTED: not locally checked/stable"); return;
    }
    Saved old = saved;
    saved.mask = 0; saved.reset = true;
    if (!persist()) { saved = old; Serial.println("DETECT STORAGE FAULT"); }
    else Serial.println("DETECT RESET SAVED");
  }

}

void console() {
  static char line[300];
  static size_t len = 0;
  static bool overflow = false;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r' || c == '\n') {
      if (len && !overflow) { line[len] = 0; serialLine(line); }
      memset(line, 0, sizeof(line));
      len = 0; overflow = false;
    } else if (c && len < sizeof(line)-1) line[len++] = c;
    else overflow = true;
  }
}
std::atomic<int> wifiReason{-1};
void diagnoseWifi(const StationConfig& n) {
  if (!n.name[0]) { Serial.println("WiFi target is empty"); return; }
  WiFi.disconnect(false, false);
  delay(150);
  int count = WiFi.scanNetworks(false, true, false, 180, 0, n.name);
  if (count < 0) {
    Serial.printf("WiFi target scan unavailable (code=%d)\n", count);
  } else if (count == 0) {
    Serial.println("WiFi target visible=NO");
  } else {
    int best = 0;
    for (int i = 1; i < count && i < 255; i++) {
      if (WiFi.RSSI(i) > WiFi.RSSI(best)) best = i;
    }
    Serial.printf("WiFi target visible=YES channel=%ld rssi=%ld auth=%d\n",
      (long)WiFi.channel(best), (long)WiFi.RSSI(best), int(WiFi.encryptionType(best)));
  }
  WiFi.scanDelete();
}
void join(const StationConfig& n) {
  WiFi.disconnect(false, false);
  delay(100);
  if (n.name[0]) WiFi.begin(n.name, n.pass);
}
void reconnect(Preferences& store, bool writable, StationConfig& current) {
  Provision p{};
  if (xQueueReceive(wifiQueue, &p, 0) != pdTRUE) return;
  const char* result = writable ? "FAILED" : "STORAGE";
  if (writable) {
    diagnoseWifi(p.network);
    join(p.network);
    uint32_t start = millis();
    while (millis() - start < 20000) {
      delay(200);
      if (WiFi.status() != WL_CONNECTED || WiFi.SSID() != p.network.name || !uint32_t(WiFi.localIP())) continue;
      if (store.putBytes("station", &p.network, sizeof(StationConfig)) == sizeof(StationConfig)) {
        current = p.network;
        result = "SAVED";
      } else result = "STORAGE";
      break;
    }
    if (strcmp(result, "SAVED")) join(current);
  }
  Serial.printf("LPG1 %s %s\n", result, p.nonce);
  memset(&p, 0, sizeof(p));
  provisioning.store(false);
}
void networkTask(void*) {
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(false);
  WiFi.onEvent([](arduino_event_id_t, arduino_event_info_t info) {
    wifiReason.store(int(info.wifi_sta_disconnected.reason));
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  Preferences store;
  bool writable = store.begin("monitor-wifi", false);
  StationConfig current{};
  if (!writable || store.getBytes("station", &current, sizeof(current)) != sizeof(current)
      || !current.name[0] || current.name[32] || current.pass[63]) {
    strlcpy(current.name, WIFI_SSID, sizeof(current.name));
    strlcpy(current.pass, WIFI_PASSWORD, sizeof(current.pass));
  }
  diagnoseWifi(current);
  join(current);
  uint32_t nextJoin = millis(), sentAt = 0, checkedAt = 0;
  bool wasConnected = false, backendReady = false, authVerified = false;
  const bool hasKey = strlen(KUNCI_ALAT) >= 16;
  if (!hasKey) Serial.println("HTTPS disabled: device key not configured; USB available.");
  WiFiClientSecure tls;
  tls.setCACert(ROOT_CA);
  for (;;) {
    reconnect(store, writable, current);
    bool connected = WiFi.status() == WL_CONNECTED;
    if (connected != wasConnected) {
      Serial.println(connected ? "WiFi connected" : "WiFi disconnected");
      wasConnected = connected;
      checkedAt = 0;
      backendReady = authVerified = false;
      lastPost.store(0);
      if (connected && hasKey) configTime(0, 0, "pool.ntp.org", "time.google.com");
    }
    if (!connected && uint32_t(millis() - nextJoin) >= 20000) {
      nextJoin = millis();
      Serial.printf("WiFi reconnect; status=%d reason=%d\n", int(WiFi.status()), wifiReason.load());
      diagnoseWifi(current);
      join(current);
    }
    const bool hasClock = connected && hasKey && time(nullptr) > 1700000000;
    if (hasClock && (!checkedAt || uint32_t(millis() - checkedAt) >= 30000)) {
      checkedAt = millis();
      HTTPClient health;
      health.setConnectTimeout(4000); health.setTimeout(8000);
      backendReady = false;
      if (health.begin(tls, String(SERVER_URL) + "/healthz")) {
        int code = health.GET();
        String body = code == 200 ? health.getString() : "";
        health.end();
        backendReady = code == 200 && body.indexOf("\"benchDetector\":1") >= 0;
        Serial.printf("HTTPS health=%d; detector protocol=%s\n", code, backendReady ? "ready" : "pending");
      }
      if (!authVerified) {
        HTTPClient probe;
        probe.setConnectTimeout(4000); probe.setTimeout(8000);
        if (probe.begin(tls, String(SERVER_URL) + "/api/alat")) {
          probe.addHeader("Content-Type", "application/json");
          probe.addHeader("X-Kunci-Alat", KUNCI_ALAT);
          int code = probe.POST("{}");
          String body = code == 400 ? probe.getString() : "";
          probe.end();
          authVerified = code == 400 && body.indexOf("data tidak valid") >= 0;
          Serial.printf("HTTPS auth: %s (status=%d)\n", authVerified ? "verified" : "unverified", code);
        }
      }
      if (!backendReady || !authVerified) lastPost.store(0);
    }
    if (hasClock && backendReady && authVerified && uint32_t(millis() - sentAt) >= INTERVAL_MS) {
      sentAt = millis();
      portENTER_CRITICAL(&lock);
      Sample s = latest; bool ready = sampled;
      portEXIT_CRITICAL(&lock);
      if (ready) {
        char body[600]; encode(body, sizeof(body), s);
        HTTPClient http;
        http.setConnectTimeout(4000); http.setTimeout(6000);
        if (http.begin(tls, String(SERVER_URL) + "/api/alat")) {
          http.addHeader("Content-Type", "application/json");
          http.addHeader("X-Kunci-Alat", KUNCI_ALAT);
          int code = http.POST((uint8_t*)body, strlen(body));
          if (code == 200 && s.buzzerReady && !s.buzzerMuted && http.getString() == "SILENCE_BUZZER")
            silenceRequestedAt.store(millis());
          http.end();
          if (code == 200) lastPost.store(millis());
          else {
            lastPost.store(0);
            if (code == 401 || code == 404) { authVerified = false; backendReady = false; }
            Serial.printf("HTTPS status=%d; USB fallback\n", code);
          }
        }
      }
    }
    delay(100);
  }
}
void setup() {
  Serial.begin(115200);
  digitalWrite(PIN_RELAY, RELAY_OFF);
  pinMode(PIN_RELAY, OUTPUT);
  digitalWrite(PIN_RELAY, RELAY_OFF);
  pinMode(PIN_BUZZER, OUTPUT);
  stopOutputs();
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);
  wifiQueue = xQueueCreate(1, sizeof(Provision));
  bootAt = millis();
  bool opened = detectorStore.begin("detector-v1", false);
  storageFault = !opened;
  if (opened && detectorStore.isKey("state")) {
    if (detectorStore.getBytes("state", &saved, sizeof(saved)) != sizeof(saved) ||
        saved.magic != 0x4c504731 || saved.mask > 3 || saved.baseline < -1 ||
        saved.baseline >= 4095 - detector::GAS_MARGIN - detector::HYST) {
      saved = Saved{}; storageFault = true;
    }
  } else if (opened) persist();
  Serial.println("LPG Guard isolated bench detector; relay disabled. Explicit clean-air calibration required.");
  Serial.println("Commands: DETECT CAL GAS, DETECT CAL API, DETECT RESET (local inspection only).");
  if (wifiQueue) xTaskCreatePinnedToCore(networkTask, "network", 12288, nullptr, 1, nullptr, 0);
}
void loop() {
  uint32_t now = millis();
  if (wifiQueue) console();
  readyForCalibration = uint32_t(now - bootAt) >= WARMUP_MS;
  const bool enabled = DETECTOR_BENCH_ENABLED && !storageFault;
  gasChannel.sample(average(PIN_GAS), !readyForCalibration,
    enabled && saved.baseline >= 0, saved.baseline + detector::GAS_MARGIN, true);
  fireChannel.sample(average(PIN_FLAME), false, enabled && saved.flameVerified, detector::FLAME_LIMIT, false);
  uint8_t mask = (gasChannel.active ? 1 : 0) | (fireChannel.active ? 2 : 0);
  if (mask & ~saved.mask) {
    saved.mask |= mask; saved.reset = false;
    outputs(); // buzzer before persistence/network
    persist();
  }
  if (gasChannel.health == detector::READY && flameReadyForReset() &&
      !gasChannel.active && !fireChannel.active && gasChannel.hits == 0 && fireChannel.hits == 0 &&
      !storageFault) {
    if (!safeSince) safeSince = millis();
  } else safeSince = 0;
  const bool gasOnlyBench = DETECTOR_BENCH_ENABLED && LPG_GAS_ONLY_BENCH && !saved.flameVerified;
  const bool stable = safeSince && uint32_t(millis() - safeSince) >= 5000;
  const bool buzzerReady = gasOnlyBench && saved.mask == 1 && stable;
  const uint32_t silenceAt = silenceRequestedAt.exchange(0);
  if (!buzzerReady) buzzerMuted = false;
  else if (silenceAt && uint32_t(millis() - silenceAt) < INTERVAL_MS) buzzerMuted = true;
  outputs();
  Sample s{gasChannel.value, fireChannel.value, saved.baseline, gasChannel.health, fireChannel.health,
    gasChannel.active, fireChannel.active, bool(saved.mask & 1), bool(saved.mask & 2), storageFault,
    saved.reset && stable && !saved.mask && !storageFault,
    gasOnlyBench, buzzerReady, buzzerMuted, beep};
  portENTER_CRITICAL(&lock);
  latest = s; sampled = true;
  portEXIT_CRITICAL(&lock);
  now = millis();
  if (usb && uint32_t(now - usbAt) > 6000) usb = false;
  if (usb && uint32_t(now - reportAt) >= INTERVAL_MS) {
    reportAt = now;
    uint32_t sent = lastPost.load();
    if (sent && uint32_t(now - sent) < 6000) Serial.println("LPG1 WIFI");
    else { char body[600]; encode(body, sizeof(body), s); Serial.printf("LPG1 DATA %s\n", body); }
  }
  if (uint32_t(now - lastPrint) >= 2000) {
    lastPrint = now;
    Serial.printf("ADC gas=%d (%s), api=%d (%s), alarm=%d, wifi=%s, storage=%s\n",
      s.gas, detector::name(s.gasHealth), s.flame, detector::name(s.flameHealth),
      int(saved.mask), WiFi.status() == WL_CONNECTED ? "OK" : "OFF", storageFault ? "FAULT" : "OK");
  }
}
const char ROOT_CA[] = R"CERT(
-----BEGIN CERTIFICATE-----
MIICCTCCAY6gAwIBAgINAgPlwGjvYxqccpBQUjAKBggqhkjOPQQDAzBHMQswCQYD
VQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEUMBIG
A1UEAxMLR1RTIFJvb3QgUjQwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAwMDAw
WjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2Vz
IExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjQwdjAQBgcqhkjOPQIBBgUrgQQAIgNi
AATzdHOnaItgrkO4NcWBMHtLSZ37wWHO5t5GvWvVYRg1rkDdc/eJkTBa6zzuhXyi
QHY7qca4R9gq55KRanPpsXI5nymfopjTX15YhmUPoYRlBtHci8nHc8iMai/lxKvR
HYqjQjBAMA4GA1UdDwEB/wQEAwIBhjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQW
BBSATNbrdP9JNqPV2Py1PsVq8JQdjDAKBggqhkjOPQQDAwNpADBmAjEA6ED/g94D
9J+uHXqnLrmvT/aDHQ4thQEd0dlq7A/Cr8deVl5c1RxYIigL9zC2L7F8AjEA8GE8
p/SgguMh1YQdc4acLa/KNJvxn7kjNuK8YAOdgLOaVsjh4rsUecrNIdSUtUlD
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIIFVzCCAz+gAwIBAgINAgPlk28xsBNJiGuiFzANBgkqhkiG9w0BAQwFADBHMQsw
CQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEU
MBIGA1UEAxMLR1RTIFJvb3QgUjEwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAw
MDAwWjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZp
Y2VzIExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjEwggIiMA0GCSqGSIb3DQEBAQUA
A4ICDwAwggIKAoICAQC2EQKLHuOhd5s73L+UPreVp0A8of2C+X0yBoJx9vaMf/vo
27xqLpeXo4xL+Sv2sfnOhB2x+cWX3u+58qPpvBKJXqeqUqv4IyfLpLGcY9vXmX7w
Cl7raKb0xlpHDU0QM+NOsROjyBhsS+z8CZDfnWQpJSMHobTSPS5g4M/SCYe7zUjw
TcLCeoiKu7rPWRnWr4+wB7CeMfGCwcDfLqZtbBkOtdh+JhpFAz2weaSUKK0Pfybl
qAj+lug8aJRT7oM6iCsVlgmy4HqMLnXWnOunVmSPlk9orj2XwoSPwLxAwAtcvfaH
szVsrBhQf4TgTM2S0yDpM7xSma8ytSmzJSq0SPly4cpk9+aCEI3oncKKiPo4Zor8
Y/kB+Xj9e1x3+naH+uzfsQ55lVe0vSbv1gHR6xYKu44LtcXFilWr06zqkUspzBmk
MiVOKvFlRNACzqrOSbTqn3yDsEB750Orp2yjj32JgfpMpf/VjsPOS+C12LOORc92
wO1AK/1TD7Cn1TsNsYqiA94xrcx36m97PtbfkSIS5r762DL8EGMUUXLeXdYWk70p
aDPvOmbsB4om3xPXV2V4J95eSRQAogB/mqghtqmxlbCluQ0WEdrHbEg8QOB+DVrN
VjzRlwW5y0vtOUucxD/SVRNuJLDWcfr0wbrM7Rv1/oFB2ACYPTrIrnqYNxgFlQID
AQABo0IwQDAOBgNVHQ8BAf8EBAMCAYYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4E
FgQU5K8rJnEaK0gnhS9SZizv8IkTcT4wDQYJKoZIhvcNAQEMBQADggIBAJ+qQibb
C5u+/x6Wki4+omVKapi6Ist9wTrYggoGxval3sBOh2Z5ofmmWJyq+bXmYOfg6LEe
QkEzCzc9zolwFcq1JKjPa7XSQCGYzyI0zzvFIoTgxQ6KfF2I5DUkzps+GlQebtuy
h6f88/qBVRRiClmpIgUxPoLW7ttXNLwzldMXG+gnoot7TiYaelpkttGsN/H9oPM4
7HLwEXWdyzRSjeZ2axfG34arJ45JK3VmgRAhpuo+9K4l/3wV3s6MJT/KYnAK9y8J
ZgfIPxz88NtFMN9iiMG1D53Dn0reWVlHxYciNuaCp+0KueIHoI17eko8cdLiA6Ef
MgfdG+RCzgwARWGAtQsgWSl4vflVy2PFPEz0tv/bal8xa5meLMFrUKTX5hgUvYU/
Z6tGn6D/Qqc6f1zLXbBwHSs09dR2CQzreExZBfMzQsNhFRAbd03OIozUhfJFfbdT
6u9AWpQKXCBfTkBdYiJ23//OYb2MI3jSNwLgjt7RETeJ9r/tSQdirpLsQBqvFAnZ
0E6yove+7u7Y/9waLd64NnHi/Hm3lCXRSHNboTXns5lndcEZOitHTtNCjv0xyBZm
2tIMPNuzjsmhDYAPexZ3FL//2wmUspO8IFgV6dtxQ/PeEMMA3KgqlbbC1j+Qa3bb
bP6MvPJwNQzcmRk13NfIRmPVNnGuV/u3gm3c
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+
0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U
A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW
T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH
B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC
B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv
KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn
OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn
jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw
qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI
rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV
HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq
hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL
ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ
3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK
NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5
ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur
TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC
jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc
oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq
4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA
mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d
emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIICGzCCAaGgAwIBAgIQQdKd0XLq7qeAwSxs6S+HUjAKBggqhkjOPQQDAzBPMQsw
CQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJuZXQgU2VjdXJpdHkgUmVzZWFyY2gg
R3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBYMjAeFw0yMDA5MDQwMDAwMDBaFw00
MDA5MTcxNjAwMDBaME8xCzAJBgNVBAYTAlVTMSkwJwYDVQQKEyBJbnRlcm5ldCBT
ZWN1cml0eSBSZXNlYXJjaCBHcm91cDEVMBMGA1UEAxMMSVNSRyBSb290IFgyMHYw
EAYHKoZIzj0CAQYFK4EEACIDYgAEzZvVn4CDCuwJSvMWSj5cz3es3mcFDR0HttwW
+1qLFNvicWDEukWVEYmO6gbf9yoWHKS5xcUy4APgHoIYOIvXRdgKam7mAHf7AlF9
ItgKbppbd9/w+kHsOdx1ymgHDB/qo0IwQDAOBgNVHQ8BAf8EBAMCAQYwDwYDVR0T
AQH/BAUwAwEB/zAdBgNVHQ4EFgQUfEKWrt5LSDv6kviejM9ti6lyN5UwCgYIKoZI
zj0EAwMDaAAwZQIwe3lORlCEwkSHRhtFcP9Ymd70/aTSVaYgLXTWNLxBo1BfASdW
tL4ndQavEi51mI38AjEAi/V3bNTIZargCyzuFJ0nN6T5U6VR5CmD1/iQMVtCnwr1
/q4AaOeMSQ+2b1tbFfLn
-----END CERTIFICATE-----
)CERT";
