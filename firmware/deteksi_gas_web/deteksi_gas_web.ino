#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>

const char* WIFI_SSID     = "";
const char* WIFI_PASSWORD = "";
const char* SERVER_URL    = "https://lpg-guard.onrender.com";
const char* KUNCI_ALAT    = "";

const int GAS_MARGIN      = 150;
const int FLAME_THRESHOLD = 1500;
const unsigned long WARMUP_MS = 60000;
const unsigned long KIRIM_MS  = 2000;
const unsigned long USB_MS    = 6000;
const char* ID_ALAT           = "esp32-01";

const int PIN_MQ     = 34;
const int PIN_FLAME  = 32;
const int PIN_BUZZER = 25;
const int PIN_RELAY  = 27;
const int PIN_LED    = 2;

const bool BUZZER_PASSIVE    = true;
const int  BUZZER_FREQ       = 2000;
const int  FLAME_FREQ        = 4250;
const bool BUZZER_ACTIVE_LOW = false;
const bool RELAY_ACTIVE_LOW  = true;

extern const char ROOT_CA[];

struct Kondisi {
  int gas, naik, api;
  bool adaGas, adaApi, alarmGas, alarmApi, valveTutup, pemanasan;
  uint32_t ack;
  bool berhasil;
};
enum Perintah { TIDAK_ADA, TUTUP, RESET };

portMUX_TYPE kunci = portMUX_INITIALIZER_UNLOCKED;
Kondisi  kondisiBersama = {};
bool     kondisiSiap    = false;
Perintah perintahMasuk  = TIDAK_ADA;
uint32_t idMasuk        = 0;
unsigned long wifiBerhasil  = 0;
bool          pernahBerhasil = false;

struct Jaringan { char nama[33]; char sandi[64]; };
struct PermintaanWifi { Jaringan jaringan; char nonce[33]; };
QueueHandle_t antreanWifi = nullptr;
volatile bool sedangAturWifi = false;

char   barisUsb[300];
size_t panjangUsb = 0;
bool   barisTerlalu = false;
char   nonceUsb[33] = "";
unsigned long nonceDibuat = 0;
bool   usbAktif = false;
unsigned long usbTerakhir = 0;
unsigned long usbKirim    = 0;
Kondisi usbLama = {};

Kondisi k = {};
int  gasBaseline  = 0;
bool manualClosed = false;
unsigned long lastPrint = 0;
unsigned long lastStep  = 0;
int  patternStep = 0;
int  currentFreq = -1;

void buzzerIdle() {
  digitalWrite(PIN_BUZZER, BUZZER_ACTIVE_LOW ? HIGH : LOW);
}

void buzzerSet(int freq) {
  if (freq == currentFreq) return;
  currentFreq = freq;
  if (BUZZER_PASSIVE) {
    if (freq > 0) tone(PIN_BUZZER, freq);
    else { noTone(PIN_BUZZER); buzzerIdle(); }
  } else {
    if (freq > 0) digitalWrite(PIN_BUZZER, BUZZER_ACTIVE_LOW ? LOW : HIGH);
    else          buzzerIdle();
  }
}

void setRelay(bool on) {
  digitalWrite(PIN_RELAY, (on != RELAY_ACTIVE_LOW) ? HIGH : LOW);
}

int readAverage(int pin, int samples) {
  long total = 0;
  for (int i = 0; i < samples; i++) { total += analogRead(pin); delay(5); }
  return total / samples;
}

void playAlarm() {
  if (k.alarmApi) {
    buzzerSet(FLAME_FREQ);
  } else {
    unsigned long interval = (patternStep == 0) ? 400 : 150;
    if (millis() - lastStep > interval) {
      lastStep = millis();
      patternStep = (patternStep + 1) % 2;
    }
    buzzerSet(patternStep == 0 ? BUZZER_FREQ : 0);
  }
}

bool tryReset(const char* sumber) {
  if (k.adaGas || k.adaApi) {
    Serial.println(">> Reset ditolak, masih berbahaya.");
    return false;
  }
  k.alarmGas = false;
  k.alarmApi = false;
  manualClosed = false;
  Serial.print(">> Alarm di-reset dari ");
  Serial.println(sumber);
  return true;
}

void jalankanPerintahDashboard() {
  portENTER_CRITICAL(&kunci);
  Perintah p = perintahMasuk;
  uint32_t id = idMasuk;
  perintahMasuk = TIDAK_ADA;
  portEXIT_CRITICAL(&kunci);

  if (p == TIDAK_ADA) return;
  if (p == TUTUP) {
    manualClosed = true;
    k.berhasil = true;
    Serial.println(">> Valve ditutup dari dashboard.");
  } else {
    k.berhasil = tryReset("dashboard");
  }
  k.ack = id;
}

void terimaPerintah(const char* teks) {
  char* akhir = nullptr;
  uint32_t id = strtoul(teks, &akhir, 10);
  if (id == 0 || akhir == teks) return;
  Perintah p = !strcmp(akhir, " tutup") ? TUTUP : !strcmp(akhir, " reset") ? RESET : TIDAK_ADA;
  if (p == TIDAK_ADA) return;
  portENTER_CRITICAL(&kunci);
  if (id != idMasuk) {
    perintahMasuk = p;
    idMasuk = id;
  }
  portEXIT_CRITICAL(&kunci);
}

void tombolSerial(char c) {
  if (c == 'r' || c == 'R') {
    tryReset("Serial");
  } else if ((c == 'b' || c == 'B') && !k.pemanasan) {
    gasBaseline = readAverage(PIN_MQ, 50);
    Serial.print(">> Baseline baru: ");
    Serial.println(gasBaseline);
  }
}

bool bacaHex(const char* hex, char* hasil, size_t kapasitas, size_t minimum) {
  size_t n = strlen(hex);
  if (n % 2 || n / 2 < minimum || n / 2 >= kapasitas) return false;
  for (size_t i = 0; i < n; i += 2) {
    if (!isxdigit((unsigned char)hex[i]) || !isxdigit((unsigned char)hex[i + 1])) return false;
    char pasangan[] = { hex[i], hex[i + 1], 0 };
    int v = strtol(pasangan, nullptr, 16);
    if (v < 32 || v == 127) return false;
    hasil[i / 2] = char(v);
  }
  hasil[n / 2] = 0;
  return true;
}

void aturWifi(char* isi) {
  char* sisa = nullptr;
  char* nonce = strtok_r(isi, " ", &sisa);
  char* nama  = strtok_r(nullptr, " ", &sisa);
  char* sandi = strtok_r(nullptr, " ", &sisa);
  if (!nonceUsb[0] || millis() - nonceDibuat > 10000) return;
  PermintaanWifi p = {};
  if (!nonce || strcmp(nonce, nonceUsb) || !nama || !sandi ||
      !bacaHex(nama, p.jaringan.nama, sizeof(p.jaringan.nama), 1) ||
      !bacaHex(sandi, p.jaringan.sandi, sizeof(p.jaringan.sandi), 8)) {
    Serial.println("\nLPG1 INVALID");
    return;
  }
  strlcpy(p.nonce, nonceUsb, sizeof(p.nonce));
  nonceUsb[0] = 0;
  sedangAturWifi = true;
  if (xQueueSend(antreanWifi, &p, 0) != pdTRUE) {
    sedangAturWifi = false;
    Serial.println("\nLPG1 BUSY");
  }
}

void prosesBarisUsb(char* baris) {
  if (!strcmp(baris, "LPG1 USB")) {
    if (!usbAktif) usbKirim = millis() - KIRIM_MS;
    usbAktif = true;
    usbTerakhir = millis();
  } else if (!strncmp(baris, "LPG1 CMD ", 9)) {
    terimaPerintah(baris + 9);
  } else if (!strcmp(baris, "LPG1 HELLO") || !strncmp(baris, "LPG1 SET ", 9)) {
    if (k.alarmGas || k.alarmApi || sedangAturWifi) {
      Serial.println("\nLPG1 BUSY");
    } else if (baris[5] == 'H') {
      snprintf(nonceUsb, sizeof(nonceUsb), "%08lx%08lx%08lx%08lx",
               (unsigned long)esp_random(), (unsigned long)esp_random(),
               (unsigned long)esp_random(), (unsigned long)esp_random());
      nonceDibuat = millis();
      Serial.printf("\nLPG1 READY %s %s\n", ID_ALAT, nonceUsb);
    } else {
      aturWifi(baris + 9);
    }
  }
}

void jalankanPerintahSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      barisUsb[panjangUsb] = 0;
      if (panjangUsb && !barisTerlalu) prosesBarisUsb(barisUsb);
      panjangUsb = 0;
      barisTerlalu = false;
    } else if (panjangUsb == 0 && !barisTerlalu && strchr("rRbB", c)) {
      tombolSerial(c);
    } else if (panjangUsb < sizeof(barisUsb) - 1) {
      barisUsb[panjangUsb++] = c;
    } else {
      barisTerlalu = true;
    }
  }
}

const char* yaTidak(bool b) { return b ? "true" : "false"; }

void buatIsi(char* isi, size_t ukuran, const Kondisi& d) {
  snprintf(isi, ukuran,
    "{\"gas\":%d,\"naik\":%d,\"margin\":%d,\"api\":%d,\"batasApi\":%d,"
    "\"adaGas\":%s,\"adaApi\":%s,\"alarmGas\":%s,\"alarmApi\":%s,"
    "\"valveTutup\":%s,\"pemanasan\":%s,\"ack\":%lu,\"berhasil\":%s}",
    d.gas, d.naik, GAS_MARGIN, d.api, FLAME_THRESHOLD,
    yaTidak(d.adaGas), yaTidak(d.adaApi), yaTidak(d.alarmGas), yaTidak(d.alarmApi),
    yaTidak(d.valveTutup), yaTidak(d.pemanasan), (unsigned long)d.ack, yaTidak(d.berhasil));
}

bool berubahPenting(const Kondisi& a, const Kondisi& b) {
  return a.alarmGas != b.alarmGas || a.alarmApi != b.alarmApi ||
         a.valveTutup != b.valveTutup || a.ack != b.ack;
}

void kirimLewatUsb() {
  if (usbAktif && millis() - usbTerakhir > USB_MS) usbAktif = false;
  if (!usbAktif || (!berubahPenting(k, usbLama) && millis() - usbKirim < KIRIM_MS)) return;
  usbKirim = millis();
  usbLama = k;
  portENTER_CRITICAL(&kunci);
  bool lewatWifi = pernahBerhasil && millis() - wifiBerhasil < USB_MS;
  portEXIT_CRITICAL(&kunci);
  if (lewatWifi) {
    Serial.println("\nLPG1 WIFI");
    return;
  }
  char isi[400];
  buatIsi(isi, sizeof(isi), k);
  Serial.printf("\nLPG1 DATA %s\n", isi);
}

bool kirimKeServer(HTTPClient& http, WiFiClientSecure& client, const Kondisi& d) {
  char isi[400];
  buatIsi(isi, sizeof(isi), d);

  if (!http.begin(client, String(SERVER_URL) + "/api/alat")) return false;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Kunci-Alat", KUNCI_ALAT);
  int kode = http.POST((uint8_t*)isi, strlen(isi));
  String balasan = (kode == 200) ? http.getString() : "";
  http.end();

  if (kode != 200) {
    Serial.print("Gagal kirim ke server, kode ");
    Serial.print(kode);
    if (kode == 401)     Serial.println(" (KUNCI_ALAT tidak sama dengan di Render)");
    else if (kode == 404) Serial.println(" (cek SERVER_URL)");
    else if (kode < 0)   Serial.println(" (server tidak terjangkau, mungkin baru bangun)");
    else                 Serial.println();
    return false;
  }

  portENTER_CRITICAL(&kunci);
  wifiBerhasil = millis();
  pernahBerhasil = true;
  portEXIT_CRITICAL(&kunci);
  terimaPerintah(balasan.c_str());
  return true;
}

void sambungWifi(const Jaringan& j) {
  WiFi.disconnect();
  if (j.nama[0]) WiFi.begin(j.nama, j.sandi);
}

void cobaWifiBaru(Jaringan& jaringan, Preferences& simpanan, bool bisaSimpan) {
  PermintaanWifi p;
  if (xQueueReceive(antreanWifi, &p, 0) != pdTRUE) return;
  const char* hasil = bisaSimpan ? "FAILED" : "STORAGE";
  if (bisaSimpan) {
    sambungWifi(p.jaringan);
    unsigned long mulai = millis();
    while (millis() - mulai < 20000) {
      delay(250);
      if (WiFi.status() != WL_CONNECTED || WiFi.SSID() != p.jaringan.nama) continue;
      if (simpanan.putBytes("jaringan", &p.jaringan, sizeof(Jaringan)) == sizeof(Jaringan)) {
        jaringan = p.jaringan;
        hasil = "SAVED";
      } else {
        hasil = "STORAGE";
      }
      break;
    }
    if (strcmp(hasil, "SAVED")) sambungWifi(jaringan);
  }
  Serial.printf("\nLPG1 %s %s\n", hasil, p.nonce);
  memset(&p, 0, sizeof(p));
  sedangAturWifi = false;
}

void tugasJaringan(void*) {
  WiFiClientSecure client;
  client.setCACert(ROOT_CA);
  HTTPClient http;
  http.setReuse(true);
  http.setConnectTimeout(10000);
  http.setTimeout(10000);

  WiFi.mode(WIFI_STA);
  Preferences simpanan;
  bool bisaSimpan = simpanan.begin("wifi", false);
  Jaringan jaringan = {};
  if (!bisaSimpan || simpanan.getBytes("jaringan", &jaringan, sizeof(jaringan)) != sizeof(jaringan)) {
    strlcpy(jaringan.nama, WIFI_SSID, sizeof(jaringan.nama));
    strlcpy(jaringan.sandi, WIFI_PASSWORD, sizeof(jaringan.sandi));
  }
  sambungWifi(jaringan);
  unsigned long terakhirCoba = millis();
  unsigned long terakhirKirim = 0;
  bool tadiTerhubung = false;
  Kondisi lama = {};

  for (;;) {
    cobaWifiBaru(jaringan, simpanan, bisaSimpan);
    bool terhubung = WiFi.status() == WL_CONNECTED;
    if (terhubung != tadiTerhubung) {
      tadiTerhubung = terhubung;
      if (terhubung) { Serial.print("WiFi terhubung, IP: "); Serial.println(WiFi.localIP()); }
      else Serial.println("WiFi terputus, alarm lokal tetap jalan.");
    }
    if (!terhubung) {
      if (jaringan.nama[0] && millis() - terakhirCoba > 30000) {
        terakhirCoba = millis();
        Serial.println("Mencoba WiFi lagi...");
        sambungWifi(jaringan);
      }
      delay(200);
      continue;
    }
    terakhirCoba = millis();

    portENTER_CRITICAL(&kunci);
    Kondisi d = kondisiBersama;
    bool siap = kondisiSiap;
    portEXIT_CRITICAL(&kunci);

    bool berubah = berubahPenting(d, lama);
    if (siap && (berubah || millis() - terakhirKirim >= KIRIM_MS)) {
      if (kirimKeServer(http, client, d)) lama = d;
      else delay(2000);
      terakhirKirim = millis();
    }
    delay(50);
  }
}

void setup() {
  Serial.setRxBufferSize(512);
  Serial.begin(115200);

  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_RELAY, OUTPUT);
  pinMode(PIN_LED, OUTPUT);

  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  buzzerSet(0);
  digitalWrite(PIN_LED, LOW);
  setRelay(true);

  k.pemanasan = true;
  Serial.println("Pemanasan sensor gas 60 detik. Deteksi api sudah aktif.");
  Serial.println("Serial: 'r' reset, 'b' kalibrasi ulang.");

  antreanWifi = xQueueCreate(1, sizeof(PermintaanWifi));
  xTaskCreatePinnedToCore(tugasJaringan, "jaringan", 12288, nullptr, 1, nullptr, 0);
}

void loop() {
  if (k.pemanasan && millis() >= WARMUP_MS) {
    gasBaseline = readAverage(PIN_MQ, 50);
    k.pemanasan = false;
    Serial.print("Sistem siap. Baseline gas: ");
    Serial.println(gasBaseline);
    if (!k.alarmApi) { buzzerSet(BUZZER_FREQ); delay(150); buzzerSet(0); }
  }

  k.gas    = readAverage(PIN_MQ, 10);
  k.api    = readAverage(PIN_FLAME, 10);
  k.naik   = k.pemanasan ? 0 : k.gas - gasBaseline;
  k.adaGas = !k.pemanasan && k.naik > GAS_MARGIN;
  k.adaApi = k.api < FLAME_THRESHOLD;
  if (k.adaGas) k.alarmGas = true;
  if (k.adaApi) k.alarmApi = true;

  jalankanPerintahDashboard();
  jalankanPerintahSerial();

  bool alarm = k.alarmGas || k.alarmApi;
  k.valveTutup = alarm || manualClosed;
  setRelay(!k.valveTutup);
  digitalWrite(PIN_LED, k.valveTutup ? HIGH : LOW);
  if (alarm) playAlarm();
  else       buzzerSet(0);

  portENTER_CRITICAL(&kunci);
  kondisiBersama = k;
  kondisiSiap = true;
  portEXIT_CRITICAL(&kunci);
  kirimLewatUsb();

  if (millis() - lastPrint > 500) {
    lastPrint = millis();
    Serial.printf("Gas: %d (naik %d) | Api: %d | WiFi: %s | Status: ",
                  k.gas, k.naik, k.api, WiFi.status() == WL_CONNECTED ? "OK" : "putus");
    if (k.adaApi)            Serial.println("BAHAYA - API!");
    else if (k.adaGas)       Serial.println("BAHAYA - GAS!");
    else if (alarm)          Serial.println("Alarm aktif (reset via r atau dashboard)");
    else if (k.pemanasan)    Serial.println("Pemanasan");
    else if (manualClosed)   Serial.println("Valve ditutup manual");
    else                     Serial.println("Aman");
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
