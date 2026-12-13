#pragma once
// USB only. No credentials on MQTT, HTTP, serial output or in the alarm record.
struct Station {
  char name[33];
  char pass[64];
};
struct Provision {
  Station network;
  char challenge[33];
  uint32_t sent;
};
QueueHandle_t credentials = nullptr;
std::atomic<bool> updatingWifi{false};
bool brokerConfigured() {
  return BROKER[0] && CA[0] && MQTT_USER[0] && MQTT_PASSWORD[0] && NTP[0];
}
bool decodeField(const char *hex, char *out, size_t capacity, size_t minimum) {
  size_t n = strlen(hex);
  if (n % 2 || n / 2 < minimum || n / 2 >= capacity) return false;
  for (size_t i = 0; i < n; i += 2) {
    if (!isxdigit(hex[i]) || !isxdigit(hex[i + 1])) return false;
    char pair[] = {hex[i], hex[i+1], 0};
    int v = strtol(pair, nullptr, 16);
    if (v < 32 || v == 127) return false;
    out[i / 2] = char(v);
  }
  return true;
}
void wifiCommand(char *line) {
  static char challenge[33]{};
  static uint32_t issued;
  if (!credentials || alarmOn() || armed || running != NONE ||
      storageFault || updatingWifi.load()) {
    Serial.println("LPG1 BUSY");
    return;
  }
  if (!strcmp(line, "LPG1 HELLO")) {
    makeId(challenge);
    issued = millis();
    Serial.printf("LPG1 READY %s %s\n", DEVICE, challenge);
    return;
  }
  if (strncmp(line, "LPG1 SET ", 9) || !challenge[0] ||
      uint32_t(millis() - issued) > 10000) return;
  char *ctx = nullptr;
  char *nonce = strtok_r(line + 9, " ", &ctx);
  char *ssid = strtok_r(nullptr, " ", &ctx);
  char *pass = strtok_r(nullptr, " ", &ctx);
  Provision p{};
  if (!nonce || strcmp(nonce, challenge) || !ssid || !pass ||
      strtok_r(nullptr, " ", &ctx) ||
      !decodeField(ssid, p.network.name, sizeof(p.network.name), 1) ||
      !decodeField(pass, p.network.pass, sizeof(p.network.pass), 8)) {
    Serial.println("LPG1 INVALID");
    return;
  }
  strlcpy(p.challenge, challenge, sizeof(p.challenge));
  challenge[0] = 0;
  p.sent = millis();
  updatingWifi.store(true);
  stopBench();
  if (!xQueueSend(credentials, &p, 0)) {
    updatingWifi.store(false);
    Serial.println("LPG1 BUSY");
  }
  memset(&p, 0, sizeof(p));
}
void joinWifi(const Station &network) {
  WiFi.disconnect(false, false);
  if (network.name[0]) WiFi.begin(network.name, network.pass);
}
// Called only on the network task. Keep the previous credentials until a
// candidate has actually obtained an address. One NVS entry per network.
void tryNetwork(Station &current, Preferences &storage, bool writable) {
  Provision p{};
  if (!xQueueReceive(credentials, &p, 0)) return;
  const char *result = "TIMEOUT";
  if (uint32_t(millis() - p.sent) <= 7000 && writable) {
    joinWifi(p.network);
    result = "FAILED";
    while (uint32_t(millis() - p.sent) < 22000) {
      vTaskDelay(pdMS_TO_TICKS(250));
      if (WiFi.status() != WL_CONNECTED || WiFi.SSID() != p.network.name ||
          !uint32_t(WiFi.localIP())) continue;
      if (storage.putBytes("station", &p.network, sizeof(Station)) == sizeof(Station)) {
        current = p.network;
        result = brokerConfigured() ? "SAVED" : "NO_BROKER";
      } else result = "STORAGE";
      break;
    }
    if (!strcmp(result, "FAILED") || !strcmp(result, "STORAGE")) joinWifi(current);
  } else if (!writable) result = "STORAGE";
  Serial.printf("LPG1 %s %s\n", result, p.challenge);
  memset(&p, 0, sizeof(p));
  updatingWifi.store(false);
}
