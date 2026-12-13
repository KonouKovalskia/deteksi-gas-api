// Build profile: Arduino-ESP32 4.0.0, ArduinoJson 7.4.3, MQTT by Joel Gaehwiler 2.6.0.
// No remote reset, calibration, valve activation or mute.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <MQTT.h>
#include <esp_timer.h>
#include <sys/time.h>
#include <atomic>
#if __has_include("private.h")
#include "private.h"
#else
#include "config.example.h"
#endif
#include "guard.h"
#include "guard_transport.h"

void setup() {
  initializeLocal();
  Serial.begin(115200);
  startNetwork();
}

void loop() {
  localStep();
  vTaskDelay(1);
}
