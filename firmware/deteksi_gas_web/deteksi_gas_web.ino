#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WebServer.h>
#include <DNSServer.h>
#include "driver/gpio.h"

// ============================================================
//  LPG GUARD â€” Firmware ESP32 (v2.3)
//  Alur sederhana:
//   - Gas atau api terdeteksi  -> status BAHAYA, buzzer tititititi, katup menutup.
//   - Tombol "Matikan Buzzer"  -> buzzer berhenti, status tetap BAHAYA sampai aman.
//   - Gas dan api hilang       -> alarm berhenti sendiri, buzzer siap lagi, katup membuka.
//   - Tidak ada alarm terkunci. Tidak perlu reset manual.
//
//  Wi-Fi tanpa laptop:
//   - Jika Wi-Fi belum diatur / gagal tersambung, ESP32 membuka hotspot
//     "LPG-Guard-Setup". Sambungkan HP ke hotspot itu lalu buka http://192.168.4.1
//   - Bisa juga dipicu dari dashboard (Perangkat -> Ganti Wi-Fi) atau Serial 'w'.
// ============================================================

// ---------- 1. KONFIGURASI DASAR ----------
// Nilai di bawah adalah cadangan. Setelah diatur lewat mode Wi-Fi / dashboard,
// nilai tersimpan di memori ESP32 (NVS) dan dipakai otomatis saat menyala.
const char* WIFI_SSID     = "";
const char* WIFI_PASSWORD = "";
const char* SERVER_URL    = "https://lpg-guard.onrender.com";
const char* KUNCI_ALAT    = "GANTI_KUNCI_ALAT_MINIMAL_16_KARAKTER";
const char* ID_ALAT       = "esp32-01";

// ---------- 2. SENSOR YANG DIPASANG ----------
// Sensor api plug-and-play: biarkan true. Fungsi bacaApi() mengaktifkan
// pull-up internal sebentar untuk mendeteksi sensor yang dicopot (pin
// melayang dibaca aman 4095), sehingga KY-026 bisa langsung dipasang.
const bool PAKAI_SENSOR_GAS = true;
const bool PAKAI_SENSOR_API = true;

// ---------- 3. PIN (DOIT ESP32 DEVKIT V1) ----------
const int PIN_GAS    = 34;
const int PIN_API    = 32;
const int PIN_BUZZER = 25;
const int PIN_RELAY  = 27;
const int PIN_LED    = 2;

// ---------- 4. JENIS AKTUATOR ----------
const bool BUZZER_PASSIVE    = true;
const bool BUZZER_ACTIVE_LOW = false;
const bool RELAY_ACTIVE_LOW  = true;

// ---------- 5. AMBANG BATAS & WAKTU ----------
// Ambang gas dilonggarkan ke 400 ADC di atas baseline agar tidak mudah
// terpicu fluktuasi/noise sensor saat tidak ada gas.
const int GAS_MARGIN          = 400;
const int GAS_HYSTERESIS      = 30;
const int FLAME_THRESHOLD     = 1500;
const int FLAME_HYSTERESIS    = 150;
const unsigned long WARMUP_MS       = 60000;
const unsigned long CLEAR_DELAY_MS  = 3000;
const unsigned long FLAME_CLEAR_MS  = 1000;
const unsigned long KIRIM_MS        = 1000;
const unsigned long TEST_BUZZER_MS  = 1500;

// Pola bunyi: gas = tititititi cepat, api = tiiitt tiiitt panjang
const int BUZZER_FREQ      = 2200;
const int FLAME_FREQ       = 3200;
const int GAS_BEEP_ON_MS   = 80;
const int GAS_BEEP_OFF_MS  = 80;
const int FLAME_BEEP_ON_MS = 650;
const int FLAME_BEEP_OFF_MS = 350;

// Mode setup Wi-Fi
const char* AP_NAMA                = "LPG-Guard-Setup";
const unsigned long WIFI_PROFILE_TIMEOUT_MS = 14000;
const unsigned long WIFI_DOWN_SWITCH_MS     = 20000;
const unsigned long WIFI_DOWN_SETUP_MS      = 60000;
const unsigned long SETUP_TIMEOUT_MS        = 300000;

const char FIRMWARE[] = "2.3.0";

extern const char ROOT_CA[];

// ---------- Variabel internal ----------
enum Perintah : uint8_t {
  CMD_NONE, CMD_MUTE, CMD_UNMUTE, CMD_VALVE_CLOSE,
  CMD_VALVE_OPEN, CMD_BUZZER_TEST, CMD_CALIBRATE, CMD_WIFI_SETUP
};

struct Keadaan {
  int gas, gasBaseline, gasDelta, gasMargin;
  int api, flameThreshold;
  bool gasEnabled, flameEnabled;
  bool warmup;
  uint32_t warmupLeft;
  bool adaGas, adaApi, bahaya;
  bool buzzerMuted, buzzerNyala;
  bool valveTutup, valveManual, relayNyala;
  uint32_t uptime;
  uint32_t cmdId;
  bool cmdOk;
};

struct Masuk {
  Perintah cmd;
  uint32_t id;
};

portMUX_TYPE kunci = portMUX_INITIALIZER_UNLOCKED;
Keadaan bersama = {};
Masuk perintahMasuk = { CMD_NONE, 0 };
uint32_t perintahTerakhirDiterima = 0;

bool gasEnabled = PAKAI_SENSOR_GAS;
bool flameEnabled = PAKAI_SENSOR_API;

bool warmup = false;
unsigned long warmupStart = 0;
int gasValue = 0;
int gasBaseline = 0;
int gasDelta = 0;
int apiValue = 4095;
bool gasAktif = false;
bool apiAktif = false;
unsigned long gasClearSince = 0;
unsigned long apiClearSince = 0;
bool bahaya = false;
bool buzzerMuted = false;
bool valveManual = false;
unsigned long testUntil = 0;
uint32_t ackId = 0;
bool ackOk = true;
int currentFreq = -1;
unsigned long lastPrint = 0;

String ssidEfektif;
String sandiEfektif;
String ssidCadangan;
String sandiCadangan;
String kunciEfektif;
String serverEfektif;
bool adaBaselineTersimpan = false;
uint32_t baselineTersimpan = 0;

volatile bool modeSetup = false;
volatile bool mintaSetup = false;
volatile bool setupSetelahAck = false;
volatile uint32_t ackYangDitunggu = 0;
volatile bool ackSudahTerkirim = false;
unsigned long setupMintaSejak = 0;
int kodeHttpTerakhir = 0;

WebServer webServer(80);
DNSServer dnsServer;

// ---------- Konfigurasi tersimpan (NVS) ----------
void muatKonfigurasi() {
  struct Jaringan { char nama[33]; char sandi[64]; };

  Preferences prefWifi;
  if (prefWifi.begin("wifi", true)) {
    Jaringan simpanan;
    if (prefWifi.getBytes("jaringan", &simpanan, sizeof(simpanan)) == sizeof(simpanan) && simpanan.nama[0] != '\0') {
      ssidEfektif = String(simpanan.nama);
      sandiEfektif = String(simpanan.sandi);
    }
    Jaringan cadangan;
    if (prefWifi.getBytes("jaringan2", &cadangan, sizeof(cadangan)) == sizeof(cadangan) && cadangan.nama[0] != '\0') {
      ssidCadangan = String(cadangan.nama);
      sandiCadangan = String(cadangan.sandi);
    }
    prefWifi.end();
  }
  if (ssidEfektif.length() == 0) {
    ssidEfektif = WIFI_SSID;
    sandiEfektif = WIFI_PASSWORD;
  }
  if (ssidCadangan == ssidEfektif) {
    ssidCadangan = "";
    sandiCadangan = "";
  }

  kunciEfektif = KUNCI_ALAT;
  serverEfektif = SERVER_URL;
  Preferences prefLpg;
  if (prefLpg.begin("lpg", true)) {
    if (prefLpg.isKey("kunci")) kunciEfektif = prefLpg.getString("kunci", KUNCI_ALAT);
    if (prefLpg.isKey("server")) serverEfektif = prefLpg.getString("server", SERVER_URL);
    if (prefLpg.isKey("baseline")) {
      uint32_t nilai = prefLpg.getUInt("baseline", 0);
      if (nilai >= 30 && nilai <= 4000) {
        baselineTersimpan = nilai;
        adaBaselineTersimpan = true;
      }
    }
    prefLpg.end();
  }
  while (serverEfektif.endsWith("/")) serverEfektif.remove(serverEfektif.length() - 1);
}

void simpanBaseline(int nilai) {
  Preferences pref;
  if (pref.begin("lpg", false)) {
    pref.putUInt("baseline", (uint32_t)nilai);
    pref.end();
    baselineTersimpan = nilai;
    adaBaselineTersimpan = true;
  }
}

// ---------- Output ----------
void buzzerSet(int freq) {
  if (freq == currentFreq) return;
  currentFreq = freq;
  if (BUZZER_PASSIVE) {
    if (freq > 0) {
      tone(PIN_BUZZER, freq);
    } else {
      noTone(PIN_BUZZER);
      digitalWrite(PIN_BUZZER, BUZZER_ACTIVE_LOW ? HIGH : LOW);
    }
  } else {
    bool on = freq > 0;
    digitalWrite(PIN_BUZZER, (on != BUZZER_ACTIVE_LOW) ? HIGH : LOW);
  }
}

void setRelay(bool terbuka) {
  bool level = RELAY_ACTIVE_LOW ? !terbuka : terbuka;
  digitalWrite(PIN_RELAY, level ? HIGH : LOW);
}

int readAverage(int pin, int samples) {
  long total = 0;
  for (int i = 0; i < samples; i++) {
    total += analogRead(pin);
    delay(1);
  }
  return int(total / samples);
}

// Sensor api plug-and-play. Saat KY-026 dicopot, pin ADC melayang: tanpa
// pull-up bacaannya liar, sedangkan dengan pull-up internal selalu ~4095.
// Jika sensor terpasang dan ada api, AO menarik pin sehingga hasil pull-up
// juga turun (< 3900) dan pembacaan asli (tanpa pull-up) dipakai.
int bacaApi() {
  gpio_set_pull_mode((gpio_num_t)PIN_API, GPIO_FLOATING);
  delay(1);
  int raw = readAverage(PIN_API, 6);
  gpio_set_pull_mode((gpio_num_t)PIN_API, GPIO_PULLUP_ONLY);
  delay(1);
  int up = readAverage(PIN_API, 5);
  gpio_set_pull_mode((gpio_num_t)PIN_API, GPIO_FLOATING);
  if (up >= 3900) return 4095;
  return raw;
}

const char* boolJson(bool value) {
  return value ? "true" : "false";
}

const char* namaPerintah(Perintah p) {
  switch (p) {
    case CMD_MUTE: return "mute";
    case CMD_UNMUTE: return "unmute";
    case CMD_VALVE_CLOSE: return "valve_close";
    case CMD_VALVE_OPEN: return "valve_open";
    case CMD_BUZZER_TEST: return "buzzer_test";
    case CMD_CALIBRATE: return "calibrate";
    case CMD_WIFI_SETUP: return "wifi_setup";
    default: return "-";
  }
}

Perintah teksKePerintah(const String& cmd) {
  if (cmd == "mute") return CMD_MUTE;
  if (cmd == "unmute") return CMD_UNMUTE;
  if (cmd == "valve_close") return CMD_VALVE_CLOSE;
  if (cmd == "valve_open") return CMD_VALVE_OPEN;
  if (cmd == "buzzer_test") return CMD_BUZZER_TEST;
  if (cmd == "calibrate") return CMD_CALIBRATE;
  if (cmd == "wifi_setup") return CMD_WIFI_SETUP;
  return CMD_NONE;
}

void kalibrasiUlang(const char* sumber) {
  if (!gasEnabled || warmup) {
    Serial.println(">> Kalibrasi ditolak: sensor gas belum siap.");
    return;
  }
  if (bahaya) {
    Serial.println(">> Kalibrasi ditolak: masih ada bahaya.");
    return;
  }
  gasBaseline = readAverage(PIN_GAS, 40);
  gasValue = gasBaseline;
  gasDelta = 0;
  simpanBaseline(gasBaseline);
  Serial.printf(">> Baseline gas baru (%s): %d ADC (tersimpan)\n", sumber, gasBaseline);
}

void jalankanPerintahServer() {
  Masuk p;
  portENTER_CRITICAL(&kunci);
  p = perintahMasuk;
  perintahMasuk.cmd = CMD_NONE;
  portEXIT_CRITICAL(&kunci);

  if (p.cmd == CMD_NONE || p.id == 0 || p.id == ackId) return;

  bool ok = true;
  switch (p.cmd) {
    case CMD_MUTE:
      if (bahaya) buzzerMuted = true; else ok = false;
      break;
    case CMD_UNMUTE:
      if (bahaya) buzzerMuted = false; else ok = false;
      break;
    case CMD_VALVE_CLOSE:
      valveManual = true;
      break;
    case CMD_VALVE_OPEN:
      if (bahaya) ok = false; else valveManual = false;
      break;
    case CMD_BUZZER_TEST:
      if (bahaya) ok = false; else testUntil = millis() + TEST_BUZZER_MS;
      break;
    case CMD_CALIBRATE:
      if (!gasEnabled || warmup || bahaya) {
        ok = false;
      } else {
        gasBaseline = readAverage(PIN_GAS, 40);
        gasValue = gasBaseline;
        gasDelta = 0;
        simpanBaseline(gasBaseline);
      }
      break;
    case CMD_WIFI_SETUP:
      ok = !bahaya;
      break;
    default:
      ok = false;
      break;
  }
  ackId = p.id;
  ackOk = ok;
  if (p.cmd == CMD_WIFI_SETUP && ok) {
    setupSetelahAck = true;
    ackYangDitunggu = ackId;
    ackSudahTerkirim = false;
    setupMintaSejak = millis();
  }
  Serial.printf(">> Perintah #%lu (%s): %s\n", (unsigned long)p.id, namaPerintah(p.cmd), ok ? "OK" : "DITOLAK");
}

void cekSerial() {
  while (Serial.available() > 0) {
    int c = Serial.read();
    if (c == 'm' || c == 'M') {
      if (bahaya) {
        buzzerMuted = !buzzerMuted;
        Serial.print(">> Buzzer ");
        Serial.println(buzzerMuted ? "DIMATIKAN (alarm tetap aktif)" : "dinyalakan lagi");
      } else {
        Serial.println(">> Buzzer tidak sedang berbunyi.");
      }
    } else if (c == 'b' || c == 'B') {
      kalibrasiUlang("serial");
    } else if (c == 't' || c == 'T') {
      if (bahaya) Serial.println(">> Tes buzzer dilewati: sedang ada bahaya.");
      else {
        testUntil = millis() + TEST_BUZZER_MS;
        Serial.println(">> Tes buzzer 1,5 detik (pola tititititi).");
      }
    } else if (c == 'w' || c == 'W') {
      if (bahaya) Serial.println(">> Mode atur Wi-Fi ditolak: sedang ada bahaya.");
      else mintaSetup = true;
    } else if (c == 'h' || c == 'H' || c == '?') {
      Serial.println("Serial: m = matikan/nyalakan buzzer, b = kalibrasi gas, t = tes buzzer, w = atur Wi-Fi, h = bantuan");
    }
  }
}

void bacaSensor() {
  if (warmup && millis() - warmupStart >= WARMUP_MS) {
    if (adaBaselineTersimpan) {
      gasBaseline = baselineTersimpan;
      Serial.print("Sistem siap. Baseline gas tersimpan: ");
      Serial.println(gasBaseline);
    } else {
      gasBaseline = readAverage(PIN_GAS, 40);
      simpanBaseline(gasBaseline);
      Serial.print("Sistem siap. Baseline gas baru: ");
      Serial.println(gasBaseline);
    }
    warmup = false;
    gasAktif = false;
    gasClearSince = 0;
    if (!bahaya) {
      buzzerSet(BUZZER_FREQ);
      delay(100);
      buzzerSet(0);
      currentFreq = -1;
    }
  }

  gasValue = gasEnabled ? readAverage(PIN_GAS, 6) : 0;
  apiValue = flameEnabled ? bacaApi() : 4095;
  gasDelta = gasEnabled ? (gasValue - gasBaseline) : 0;

  if (!gasEnabled || warmup) {
    gasAktif = false;
    gasClearSince = 0;
  } else {
    bool trigger = gasDelta > GAS_MARGIN;
    bool clearEnough = gasDelta <= (GAS_MARGIN - GAS_HYSTERESIS);
    if (trigger) {
      gasAktif = true;
      gasClearSince = 0;
    } else if (gasAktif && clearEnough) {
      if (!gasClearSince) gasClearSince = millis();
      if (millis() - gasClearSince >= CLEAR_DELAY_MS) {
        gasAktif = false;
        gasClearSince = 0;
      }
    } else if (!gasAktif || !clearEnough) {
      gasClearSince = 0;
    }
  }

  if (!flameEnabled) {
    apiAktif = false;
    apiClearSince = 0;
  } else {
    bool trigger = apiValue < FLAME_THRESHOLD;
    bool clearEnough = apiValue >= (FLAME_THRESHOLD + FLAME_HYSTERESIS);
    if (trigger) {
      apiAktif = true;
      apiClearSince = 0;
    } else if (apiAktif && clearEnough) {
      if (!apiClearSince) apiClearSince = millis();
      if (millis() - apiClearSince >= FLAME_CLEAR_MS) {
        apiAktif = false;
        apiClearSince = 0;
      }
    } else if (!apiAktif || !clearEnough) {
      apiClearSince = 0;
    }
  }

  bahaya = gasAktif || apiAktif;
  if (!bahaya) buzzerMuted = false;
}

void kendalikanKeluaran() {
  bool valveTutup = bahaya || valveManual;
  setRelay(!valveTutup);

  if (bahaya) {
    digitalWrite(PIN_LED, (millis() / 150) % 2 ? HIGH : LOW);
  } else {
    digitalWrite(PIN_LED, (testUntil && (long)(millis() - testUntil) < 0) ? HIGH : LOW);
  }

  bool nyala = false;
  if (bahaya && !buzzerMuted) {
    nyala = true;
    if (apiAktif) {
      bool on = (millis() % (FLAME_BEEP_ON_MS + FLAME_BEEP_OFF_MS)) < FLAME_BEEP_ON_MS;
      buzzerSet(on ? FLAME_FREQ : 0);
    } else {
      bool on = (millis() % (GAS_BEEP_ON_MS + GAS_BEEP_OFF_MS)) < GAS_BEEP_ON_MS;
      buzzerSet(on ? BUZZER_FREQ : 0);
    }
  } else if (!bahaya && testUntil && (long)(millis() - testUntil) < 0) {
    nyala = true;
    bool on = (millis() % (GAS_BEEP_ON_MS + GAS_BEEP_OFF_MS)) < GAS_BEEP_ON_MS;
    buzzerSet(on ? BUZZER_FREQ : 0);
  } else {
    if (testUntil && (long)(millis() - testUntil) >= 0) testUntil = 0;
    buzzerSet(0);
  }

  portENTER_CRITICAL(&kunci);
  bersama.gas = gasValue;
  bersama.gasBaseline = gasBaseline;
  bersama.gasDelta = gasDelta;
  bersama.gasMargin = GAS_MARGIN;
  bersama.api = apiValue;
  bersama.flameThreshold = FLAME_THRESHOLD;
  bersama.gasEnabled = gasEnabled;
  bersama.flameEnabled = flameEnabled;
  bersama.warmup = warmup;
  bersama.warmupLeft = warmup ? (uint32_t)((WARMUP_MS - (millis() - warmupStart) + 999) / 1000) : 0;
  bersama.adaGas = gasAktif;
  bersama.adaApi = apiAktif;
  bersama.bahaya = bahaya;
  bersama.buzzerMuted = buzzerMuted;
  bersama.buzzerNyala = nyala;
  bersama.valveTutup = valveTutup;
  bersama.valveManual = valveManual;
  bersama.relayNyala = !valveTutup;
  bersama.uptime = millis() / 1000;
  bersama.cmdId = ackId;
  bersama.cmdOk = ackOk;
  portEXIT_CRITICAL(&kunci);
}

void cetakStatus() {
  if (millis() - lastPrint < 2000) return;
  lastPrint = millis();
  Serial.printf("Gas: %d (naik %+d, batas +%d)%s | Api: %d%s | WiFi: %s | Buzzer: ",
                gasValue, gasDelta, GAS_MARGIN, gasEnabled ? "" : " [nonaktif]",
                apiValue, flameEnabled ? "" : " [nonaktif]",
                WiFi.status() == WL_CONNECTED ? "OK" : "putus");
  if (bahaya && !buzzerMuted) Serial.print("BUNYI");
  else if (bahaya && buzzerMuted) Serial.print("DIMATIKAN");
  else if (!bahaya && testUntil && (long)(millis() - testUntil) < 0) Serial.print("TES");
  else Serial.print("siap");
  Serial.print(" | Katup: ");
  if (bahaya || valveManual) Serial.print("TERTUTUP"); else Serial.print("terbuka");
  Serial.print(" | Status: ");
  if (warmup) {
    Serial.printf("Pemanasan (%lu dtk)\n", (unsigned long)((WARMUP_MS - (millis() - warmupStart) + 999) / 1000));
  } else if (bahaya) {
    if (gasAktif && apiAktif) Serial.println("BAHAYA - GAS & API");
    else if (apiAktif) Serial.println("BAHAYA - API");
    else Serial.println("BAHAYA - GAS");
  } else if (valveManual) {
    Serial.println("Aman (katup ditutup manual)");
  } else {
    Serial.println("AMAN");
  }
}

// ---------- Telemetri & jaringan ----------
void buatJson(char* out, size_t size, const Keadaan& d, int rssi, const char* ip, const char* ssid) {
  char ssidAman[40];
  size_t j = 0;
  for (size_t i = 0; ssid[i] && j < sizeof(ssidAman) - 1; i++) {
    char c = ssid[i];
    if (c == '"' || c == '\\' || c < 32) c = '\'';
    ssidAman[j++] = c;
  }
  ssidAman[j] = 0;

  snprintf(out, size,
    "{\"fw\":\"%s\",\"id\":\"%s\",\"gas\":%d,\"gasBaseline\":%d,\"gasDelta\":%d,"
    "\"gasMargin\":%d,\"gasEnabled\":%s,\"api\":%d,\"flameThreshold\":%d,"
    "\"flameEnabled\":%s,\"warmup\":%s,\"warmupLeft\":%lu,\"adaGas\":%s,"
    "\"adaApi\":%s,\"bahaya\":%s,\"buzzerMuted\":%s,\"buzzerNyala\":%s,"
    "\"valveTutup\":%s,\"valveManual\":%s,\"relayNyala\":%s,\"uptime\":%lu,\"rssi\":%d,"
    "\"ip\":\"%s\",\"ssid\":\"%s\",\"cmdId\":%lu,\"cmdOk\":%s}",
    FIRMWARE, ID_ALAT, d.gas, d.gasBaseline, d.gasDelta, d.gasMargin,
    boolJson(d.gasEnabled), d.api, d.flameThreshold, boolJson(d.flameEnabled),
    boolJson(d.warmup), (unsigned long)d.warmupLeft, boolJson(d.adaGas),
    boolJson(d.adaApi), boolJson(d.bahaya), boolJson(d.buzzerMuted),
    boolJson(d.buzzerNyala), boolJson(d.valveTutup), boolJson(d.valveManual),
    boolJson(d.relayNyala), (unsigned long)d.uptime, rssi, ip, ssidAman,
    (unsigned long)d.cmdId, boolJson(d.cmdOk));
}

void prosesBalasan(const String& reply, uint32_t* lastCmd) {
  int cmdKey = reply.indexOf("\"cmd\"");
  int idKey = reply.indexOf("\"id\"");
  if (cmdKey < 0 || idKey < 0) return;

  int colon = reply.indexOf(':', cmdKey);
  if (colon < 0) return;
  int pos = colon + 1;
  while (pos < (int)reply.length() && reply[pos] == ' ') pos++;
  if (pos >= (int)reply.length() || reply[pos] != '"') return;
  int endQuote = reply.indexOf('"', pos + 1);
  if (endQuote < 0) return;
  String cmd = reply.substring(pos + 1, endQuote);

  int idColon = reply.indexOf(':', idKey);
  if (idColon < 0) return;
  unsigned long id = strtoul(reply.c_str() + idColon + 1, nullptr, 10);
  Perintah p = teksKePerintah(cmd);
  if (p == CMD_NONE || id == 0) return;

  portENTER_CRITICAL(&kunci);
  if ((uint32_t)id != *lastCmd) {
    perintahMasuk.cmd = p;
    perintahMasuk.id = (uint32_t)id;
    *lastCmd = (uint32_t)id;
  }
  portEXIT_CRITICAL(&kunci);
}

bool kirimKeServer(const char* body, bool https, HTTPClient& http,
                   WiFiClientSecure& secureClient, WiFiClient& plainClient,
                   uint32_t* lastCmd) {
  String url = serverEfektif + "/api/alat";
  bool started = https ? http.begin(secureClient, url) : http.begin(plainClient, url);
  if (!started) {
    Serial.println("Gagal memulai koneksi HTTP.");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Kunci-Alat", kunciEfektif);
  int code = http.POST((uint8_t*)body, strlen(body));
  kodeHttpTerakhir = code;
  String reply = (code == 200) ? http.getString() : "";
  http.end();

  if (code != 200) {
    Serial.printf("Gagal kirim ke server (kode %d)", code);
    if (code == 401) Serial.print(" - KUNCI_ALAT tidak sama dengan server (atur lewat mode Wi-Fi / dashboard)");
    else if (code == 404) Serial.print(" - cek alamat server");
    else if (code < 0) Serial.print(" - server tidak terjangkau / sedang bangun");
    Serial.println();
    return false;
  }

  prosesBalasan(reply, lastCmd);
  return true;
}

void mulaiProfilWifi(bool cadangan) {
  WiFi.disconnect();
  if (cadangan) WiFi.begin(ssidCadangan.c_str(), sandiCadangan.c_str());
  else WiFi.begin(ssidEfektif.c_str(), sandiEfektif.c_str());
}

void tugasJaringan(void* param) {
  bool https = serverEfektif.startsWith("https://");
  WiFiClientSecure secureClient;
  WiFiClient plainClient;
  if (https) secureClient.setCACert(ROOT_CA);

  HTTPClient http;
  http.setReuse(true);
  http.setConnectTimeout(15000);
  http.setTimeout(30000);

  if (ssidEfektif.length() == 0 && ssidCadangan.length() == 0) {
    Serial.println("Wi-Fi belum diatur. Mode atur Wi-Fi akan dibuka.");
    mintaSetup = true;
    for (;;) delay(250);
  }

  bool pakaiCadangan = ssidEfektif.length() == 0 && ssidCadangan.length() > 0;
  WiFi.mode(WIFI_STA);
  mulaiProfilWifi(pakaiCadangan);
  unsigned long profilMulai = millis();
  bool bootPhase = true;
  int bootAttempts = 0;
  bool wasConnected = false;
  bool timeSyncStarted = false;
  bool hasLast = false;
  Keadaan last = {};
  uint32_t lastCmd = 0;
  unsigned long lastSent = 0;
  unsigned long lastWifiTry = 0;
  unsigned long disconnectedSince = 0;
  bool sudahGantiProfil = false;
  int authFailures = 0;

  for (;;) {
    if (modeSetup) {
      delay(200);
      continue;
    }

    bool connected = WiFi.status() == WL_CONNECTED;
    if (connected) {
      if (!wasConnected) {
        wasConnected = true;
        bootPhase = false;
        disconnectedSince = 0;
        sudahGantiProfil = false;
        Serial.print("WiFi terhubung: ");
        Serial.print(pakaiCadangan ? ssidCadangan : ssidEfektif);
        Serial.print(", IP: ");
        Serial.println(WiFi.localIP());
        if (https && !timeSyncStarted) {
          configTime(0, 0, "pool.ntp.org", "time.google.com");
          timeSyncStarted = true;
        }
      }
    } else {
      if (wasConnected) {
        wasConnected = false;
        disconnectedSince = millis();
        sudahGantiProfil = false;
        Serial.println("WiFi terputus. Alarm lokal tetap berjalan.");
      }
      if (bootPhase) {
        if (millis() - profilMulai > WIFI_PROFILE_TIMEOUT_MS) {
          if (ssidCadangan.length() > 0 && !pakaiCadangan && bootAttempts == 0) {
            bootAttempts = 1;
            pakaiCadangan = true;
            profilMulai = millis();
            Serial.print("Wi-Fi utama gagal, mencoba cadangan: ");
            Serial.println(ssidCadangan);
            mulaiProfilWifi(true);
          } else {
            bootPhase = false;
            Serial.println("Semua Wi-Fi gagal tersambung. Membuka mode atur Wi-Fi.");
            mintaSetup = true;
          }
        }
        delay(200);
        continue;
      }
      if (disconnectedSince && millis() - disconnectedSince > WIFI_DOWN_SETUP_MS) {
        disconnectedSince = 0;
        Serial.println("Wi-Fi tidak kembali. Membuka mode atur Wi-Fi.");
        mintaSetup = true;
        delay(200);
        continue;
      }
      if (!sudahGantiProfil && disconnectedSince && millis() - disconnectedSince > WIFI_DOWN_SWITCH_MS) {
        if (!pakaiCadangan && ssidCadangan.length() > 0) {
          sudahGantiProfil = true;
          pakaiCadangan = true;
          lastWifiTry = millis();
          Serial.print("Beralih ke Wi-Fi cadangan: ");
          Serial.println(ssidCadangan);
          mulaiProfilWifi(true);
          delay(200);
          continue;
        } else if (pakaiCadangan && ssidEfektif.length() > 0) {
          sudahGantiProfil = true;
          pakaiCadangan = false;
          lastWifiTry = millis();
          Serial.print("Beralih ke Wi-Fi utama: ");
          Serial.println(ssidEfektif);
          mulaiProfilWifi(false);
          delay(200);
          continue;
        }
      }
      if (millis() - lastWifiTry > 10000) {
        lastWifiTry = millis();
        mulaiProfilWifi(pakaiCadangan);
      }
      delay(200);
      continue;
    }

    if (https && time(nullptr) < 1700000000) {
      if (millis() - lastWifiTry > 10000) {
        lastWifiTry = millis();
        configTime(0, 0, "pool.ntp.org", "time.google.com");
      }
      delay(300);
      continue;
    }

    Keadaan d;
    portENTER_CRITICAL(&kunci);
    d = bersama;
    portEXIT_CRITICAL(&kunci);

    bool important = !hasLast ||
                     d.bahaya != last.bahaya ||
                     d.adaGas != last.adaGas ||
                     d.adaApi != last.adaApi ||
                     d.buzzerMuted != last.buzzerMuted ||
                     d.valveTutup != last.valveTutup ||
                     d.warmup != last.warmup ||
                     d.cmdId != last.cmdId;

    if (!important && millis() - lastSent < KIRIM_MS) {
      delay(10);
      continue;
    }

    IPAddress ip = WiFi.localIP();
    char ipStr[20];
    snprintf(ipStr, sizeof(ipStr), "%u.%u.%u.%u", ip[0], ip[1], ip[2], ip[3]);
    char body[760];
    buatJson(body, sizeof(body), d, WiFi.RSSI(), ipStr, (pakaiCadangan ? ssidCadangan : ssidEfektif).c_str());

    bool ok = kirimKeServer(body, https, http, secureClient, plainClient, &lastCmd);
    lastSent = millis();
    if (ok) {
      authFailures = 0;
      if (ackYangDitunggu != 0 && d.cmdId == ackYangDitunggu && d.cmdOk) {
        ackSudahTerkirim = true;
        ackYangDitunggu = 0;
      }
      last = d;
      hasLast = true;
    } else {
      if (kodeHttpTerakhir == 401) {
        authFailures++;
        if (authFailures >= 3) {
          authFailures = 0;
          Serial.println("Kunci alat ditolak server 3x. Membuka mode atur Wi-Fi...");
          mintaSetup = true;
        }
      }
      delay(1200);
    }
  }
}

// ---------- Mode atur Wi-Fi (hotspot sendiri) ----------
#include "setup_page.h"


String halamanPesan(const char* judul, const String& pesan, bool sukses) {
  String html = F("<!doctype html><html lang='id'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>LPG Guard</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;color:#f3f5f4;background:radial-gradient(80% 50% at 0% 0%,#8deab455,transparent 70%),#141719;padding:20px}.card{max-width:420px;background:#202427;border:1px solid #ffffff1a;border-radius:28px;padding:26px;text-align:center}.ico{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;margin:0 auto 14px;font-size:30px;background:#8deab424;color:#8deab4}.ico.bad{background:#ff8f8724;color:#ff8f87}h1{font-size:24px;margin:0 0 10px}p{color:#c9d2cf;line-height:1.55;margin:0 0 18px;font-size:14.5px}a{color:#0b1418;background:#8deab4;text-decoration:none;font-weight:800;padding:12px 20px;border-radius:999px;display:inline-block}</style></head><body><div class='card'><div class='ico");
  html += sukses ? F("'>&#10003;</div>") : F(" bad'>&#33;</div>");
  html += F("<h1>");
  html += judul;
  html += F("</h1><p>");
  html += pesan;
  html += F("</p><a href='/'>Kembali</a></div></body></html>");
  return html;
}

String jsonAman(const String& s) {
  String out;
  out.reserve(s.length() + 8);
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"' || c == '\\') out += '\\';
    if ((unsigned char)c >= 32) out += c;
  }
  return out;
}

String htmlAman(const String& s) {
  String out;
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '&') out += F("&amp;");
    else if (c == '<') out += F("&lt;");
    else if (c == '>') out += F("&gt;");
    else if (c == '"') out += F("&quot;");
    else if (c == '\'') out += F("&#39;");
    else out += c;
  }
  return out;
}

void tanganiHalamanSetup() {
  String page = FPSTR(HALAMAN_SETUP);
  page.replace("{{SSID}}", htmlAman(ssidEfektif));
  page.replace("{{SERVER}}", htmlAman(serverEfektif));
  bool kunciKurang = kunciEfektif.length() < 16 || kunciEfektif == "GANTI_KUNCI_ALAT_MINIMAL_16_KARAKTER";
  page.replace("{{KEYNOTE}}", kunciKurang
    ? "Kunci belum diatur. Tempel KUNCI_ALAT dari dashboard Render (minimal 16 karakter)."
    : "Kunci sudah tersimpan. Kosongkan kolom ini jika tidak ingin mengubahnya.");
  webServer.send(200, "text/html; charset=utf-8", page);
}

void tanganiScan() {
  int n = WiFi.scanNetworks();
  String json = "[";
  int count = 0;
  for (int i = 0; i < n && count < 25; i++) {
    String nama = WiFi.SSID(i);
    if (nama.length() == 0) continue;
    if (count) json += ',';
    json += "{\"s\":\"" + jsonAman(nama) + "\",\"r\":" + String(WiFi.RSSI(i)) +
            ",\"e\":" + String(WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? 0 : 1) + "}";
    count++;
  }
  json += "]";
  WiFi.scanDelete();
  webServer.send(200, "application/json", json);
}

void tanganiSimpan() {
  String ssid = webServer.arg("ssid");
  String pass = webServer.arg("pass");
  String kunci = webServer.arg("kunci");
  String server = webServer.arg("server");
  ssid.trim();
  kunci.trim();
  server.trim();

  if (ssid.length() == 0 || ssid.length() > 32) {
    webServer.send(200, "text/html; charset=utf-8",
                   halamanPesan("Nama Wi-Fi belum benar", "Nama Wi-Fi wajib diisi dan maksimal 32 karakter.", false));
    return;
  }
  if (pass.length() > 64) {
    webServer.send(200, "text/html; charset=utf-8",
                   halamanPesan("Sandi terlalu panjang", "Sandi Wi-Fi maksimal 64 karakter.", false));
    return;
  }
  if (kunci.length() > 0 && kunci.length() < 16) {
    webServer.send(200, "text/html; charset=utf-8",
                   halamanPesan("Kunci alat terlalu pendek", "KUNCI_ALAT minimal 16 karakter. Salin ulang dari dashboard Render.", false));
    return;
  }
  if (server.length() > 0 && !server.startsWith("http://") && !server.startsWith("https://")) {
    webServer.send(200, "text/html; charset=utf-8",
                   halamanPesan("Alamat server tidak valid", "Alamat server harus diawali http:// atau https://.", false));
    return;
  }
  if (server.length() > 0) {
    while (server.endsWith("/")) server.remove(server.length() - 1);
  }

  struct Jaringan { char nama[33]; char sandi[64]; };
  Jaringan conf;
  memset(&conf, 0, sizeof(conf));
  strlcpy(conf.nama, ssid.c_str(), sizeof(conf.nama));
  strlcpy(conf.sandi, pass.c_str(), sizeof(conf.sandi));

  Preferences prefWifi;
  if (prefWifi.begin("wifi", false)) {
    Jaringan lama;
    if (prefWifi.getBytes("jaringan", &lama, sizeof(lama)) == sizeof(lama) && lama.nama[0] != '\0' && strcmp(lama.nama, conf.nama) != 0) {
      prefWifi.putBytes("jaringan2", &lama, sizeof(lama));
    }
    prefWifi.putBytes("jaringan", &conf, sizeof(conf));
    prefWifi.end();
  }
  Preferences prefLpg;
  if (prefLpg.begin("lpg", false)) {
    if (kunci.length() > 0) prefLpg.putString("kunci", kunci);
    if (server.length() > 0) prefLpg.putString("server", server);
    prefLpg.end();
  }

  String pesan = "Wi-Fi <b>" + htmlAman(ssid) + "</b> tersimpan. ESP32 akan restart dan menyambung otomatis. Jika berhasil, perangkat muncul online di dashboard.";
  webServer.send(200, "text/html; charset=utf-8", halamanPesan("Tersimpan", pesan, true));
  delay(1200);
  ESP.restart();
}

void tanganiTidakDitemukan() {
  String path = webServer.uri();
  if (path == "/generate_204" || path == "/gen_204" || path == "/hotspot-detect.html" ||
      path == "/library/test/success.html" || path == "/connecttest.txt" ||
      path == "/ncsi.txt" || path == "/success.txt" || path == "/redirect" ||
      path == "/canonical.html") {
    webServer.sendHeader("Location", "http://lpg.guard/", true);
    webServer.send(302, "text/plain", "");
    return;
  }
  tanganiHalamanSetup();
}

void masukModeSetup() {
  modeSetup = true;
  buzzerSet(0);
  currentFreq = -1;
  valveManual = false;
  setRelay(true);
  digitalWrite(PIN_LED, LOW);

  WiFi.disconnect(true);
  delay(250);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(AP_NAMA);
  IPAddress ip = WiFi.softAPIP();
  dnsServer.start(53, "*", ip);

  webServer.on("/", HTTP_GET, tanganiHalamanSetup);
  webServer.on("/scan", HTTP_GET, tanganiScan);
  webServer.on("/save", HTTP_POST, tanganiSimpan);
  webServer.onNotFound(tanganiTidakDitemukan);
  webServer.begin();

  Serial.println();
  Serial.println("=== MODE ATUR WI-FI ===");
  Serial.print("Sambungkan HP ke Wi-Fi: ");
  Serial.println(AP_NAMA);
  Serial.println("Halaman setup biasanya terbuka otomatis. Jika tidak, buka: http://lpg.guard");
  Serial.print("Cadangan: http://");
  Serial.println(ip);
  Serial.println("Tekan tombol reset / tunggu 5 menit untuk keluar dari mode ini.");

  unsigned long mulai = millis();
  while (true) {
    dnsServer.processNextRequest();
    webServer.handleClient();
    digitalWrite(PIN_LED, (millis() / 400) % 2 ? HIGH : LOW);
    delay(5);
    if (millis() - mulai > SETUP_TIMEOUT_MS) {
      Serial.println("Mode atur Wi-Fi selesai tanpa perubahan. Restart...");
      delay(300);
      ESP.restart();
    }
  }
}

// ---------- Setup & loop ----------
void setup() {
  Serial.begin(115200);
  delay(200);

  muatKonfigurasi();

  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_RELAY, OUTPUT);
  pinMode(PIN_LED, OUTPUT);

  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  buzzerSet(0);
  digitalWrite(PIN_LED, LOW);
  setRelay(true);

  warmup = gasEnabled;
  warmupStart = millis();
  if (!gasEnabled) gasBaseline = 0;

  bersama.gasEnabled = gasEnabled;
  bersama.flameEnabled = flameEnabled;
  bersama.gasMargin = GAS_MARGIN;
  bersama.flameThreshold = FLAME_THRESHOLD;
  bersama.api = 4095;
  bersama.bahaya = false;

  Serial.println();
  Serial.printf("LPG GUARD ESP32 v%s\n", FIRMWARE);
  Serial.printf("Sensor gas: %s | Sensor api: %s (plug-and-play)\n", gasEnabled ? "AKTIF" : "nonaktif", flameEnabled ? "AKTIF" : "nonaktif");
  Serial.printf("Server: %s | ID alat: %s\n", serverEfektif.c_str(), ID_ALAT);
  bool kunciKurang = kunciEfektif.length() < 16 || kunciEfektif == "GANTI_KUNCI_ALAT_MINIMAL_16_KARAKTER";
  Serial.printf("Kunci alat: %s\n", kunciKurang ? "BELUM DIATUR (atur lewat mode Wi-Fi)" : "tersimpan");
  if (ssidEfektif.length() > 0) Serial.printf("Wi-Fi utama: %s\n", ssidEfektif.c_str());
  else Serial.println("Wi-Fi utama belum diatur.");
  if (ssidCadangan.length() > 0) Serial.printf("Wi-Fi cadangan: %s\n", ssidCadangan.c_str());
  if (gasEnabled) Serial.println("Pemanasan sensor gas 60 detik. Deteksi api plug-and-play aktif otomatis.");
  Serial.println("Serial: m = buzzer, b = kalibrasi gas, t = tes buzzer, w = atur Wi-Fi, h = bantuan");

  xTaskCreatePinnedToCore(tugasJaringan, "jaringan", 16384, nullptr, 1, nullptr, 0);
}

void loop() {
  bacaSensor();
  jalankanPerintahServer();
  cekSerial();
  kendalikanKeluaran();
  cetakStatus();

  if (setupSetelahAck) {
    if (ackSudahTerkirim || millis() - setupMintaSejak > 6000) {
      setupSetelahAck = false;
      ackSudahTerkirim = false;
      ackYangDitunggu = 0;
      if (!bahaya) masukModeSetup();
    }
  }
  if (mintaSetup) {
    if (!bahaya) {
      mintaSetup = false;
      masukModeSetup();
    }
  }
  delay(4);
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
