#pragma once
// Keep a distinct filename from the ESP32 core's Network.h on Windows.
// Network task owns TLS, MQTT and blocking reconnects. No actuator access.
const String topic = String("lpg/v1/") + DEVICE + "/";
void onMessage(String &path, String &body) {
  Incoming msg{};
  if (body.length() >= sizeof(msg.body))
    return;
  if (path == topic + "commands")
    strlcpy(msg.topic, "commands", sizeof(msg.topic));
  else if (path == topic + "event-receipt")
    strlcpy(msg.topic, "event-receipt", sizeof(msg.topic));
  else
    return;
  strlcpy(msg.body, body.c_str(), sizeof(msg.body));
  xQueueSend(incoming, &msg, 0);
}
String presence(const char *identity, const char *status) {
  JsonDocument p;
  p["schemaVersion"] = 1;
  p["deviceId"] = DEVICE;
  p["bootId"] = boot;
  p["linkId"] = identity;
  p["status"] = status;
  String out;
  serializeJson(p, out);
  return out;
}
void networkTask(void *) {
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  Station current{};
  Preferences network;
  const bool writable = network.begin("guard-wifi", false);
  if (!writable || !network.isKey("station") ||
      network.getBytes("station", &current, sizeof(current)) != sizeof(current) ||
      !current.name[0] || current.name[32] || current.pass[63]) {
    strlcpy(current.name, SSID, sizeof(current.name));
    strlcpy(current.pass, WIFI_PASSWORD, sizeof(current.pass));
  }
  joinWifi(current);
  uint32_t attempted = millis();
  if (NTP[0]) configTime(0, 0, NTP);
  WiFiClientSecure tls;
  tls.setCACert(CA);
  MQTTClient mqtt(2048, 2048);
  mqtt.begin(BROKER, 8883, tls);
  mqtt.onMessage(onMessage);
  mqtt.setCleanSession(true);
  mqtt.setKeepAlive(12);
  mqtt.setTimeout(2000);
  uint32_t backoff = 1000;
  for (;;) {
    heartbeat.store(0);
    if (updatingWifi.load()) {
      tryNetwork(current, network, writable);
      attempted = millis();
      continue;
    }
    if (WiFi.status() != WL_CONNECTED && current.name[0] &&
        uint32_t(millis() - attempted) >= 20000) {
      attempted = millis();
      joinWifi(current);
    }
    if (!brokerConfigured() || WiFi.status() != WL_CONNECTED || !synced()) {
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }
    char identity[33];
    makeId(identity);
    const String will = presence(identity, "offline"),
                 statusTopic = topic + "presence";
    mqtt.setWill(statusTopic.c_str(), will.c_str(), true, 1);
    if (mqtt.connect(DEVICE, MQTT_USER, MQTT_PASSWORD) &&
        mqtt.subscribe(topic + "commands", 1) &&
        mqtt.subscribe(topic + "event-receipt", 1) &&
        mqtt.publish(statusTopic, presence(identity, "online"), true, 1)) {
      backoff = 1000;
      xQueueReset(telemetry);
      xQueueReset(results);
      xQueueReset(events);
      Incoming hello{};
      strlcpy(hello.topic, "link", sizeof(hello.topic));
      strlcpy(hello.body, identity, sizeof(hello.body));
      heartbeat.store(millis());
      if (xQueueSend(incoming, &hello, pdMS_TO_TICKS(250)) == pdTRUE) {
        while (!updatingWifi.load() && WiFi.status() == WL_CONNECTED && mqtt.connected() &&
               mqtt.loop()) {
          heartbeat.store(millis());
          Packet packet;
          if (xQueueReceive(results, &packet, 0) &&
              !mqtt.publish((topic + "command-result").c_str(), packet.body,
                            false, 1))
            break;
          if (xQueueReceive(telemetry, &packet, 0) &&
              !mqtt.publish((topic + "telemetry").c_str(), packet.body, false,
                            0))
            break;
          if (xQueueReceive(events, &packet, 0) &&
              !mqtt.publish((topic + "events").c_str(), packet.body, false, 1))
            break;
          vTaskDelay(pdMS_TO_TICKS(15));
        }
      }
    }
    heartbeat.store(0);
    // Closing the transport triggers the matching Last Will.
    tls.stop();
    for (uint32_t waited = 0; waited < backoff && !updatingWifi.load(); waited += 100)
      vTaskDelay(pdMS_TO_TICKS(100));
    backoff = backoff < 16000 ? backoff * 2 : 30000;
  }
}
void startNetwork() {
  credentials = xQueueCreate(1, sizeof(Provision));
  incoming = xQueueCreate(8, sizeof(Incoming));
  telemetry = xQueueCreate(1, sizeof(Packet));
  events = xQueueCreate(1, sizeof(Packet));
  results = xQueueCreate(4, sizeof(Packet));
  if (!credentials || !incoming || !telemetry || !events || !results ||
      xTaskCreate(networkTask, "guard-net", 16384, nullptr, 1, nullptr) != pdPASS)
    credentials = nullptr;
}
