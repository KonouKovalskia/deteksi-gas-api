#pragma once
// Copy to private.h. All mapping below is FROM THE SKETCH (dari sketch).
// This configuration intentionally cannot actuate or classify a sensor.
namespace cfg {
constexpr int GAS = 34, FLAME = 32, BUZZER = 25, RELAY = 27, LED = 2;
constexpr bool ACTIVE_LOW = true;
constexpr bool PINS_VERIFIED = false, RELAY_VERIFIED = false;
constexpr bool PASSIVE_BUZZER_VERIFIED = false, BENCH_VERIFIED = false;
constexpr int BASELINE = -1, GAS_DELTA = -1, FLAME_LIMIT = -1;
constexpr int GAS_HYST = -1, FLAME_HYST = -1, MIN_SAMPLES = 0;
constexpr int GAS_WARM_MS = -1, FLAME_WARM_MS = -1, STABLE_MS = -1;
constexpr unsigned REVISION = 1;
constexpr char DEVICE[] = "esp32-01";
constexpr char SSID[] = "", WIFI_PASSWORD[] = "";
constexpr char BROKER[] = "", MQTT_USER[] = "", MQTT_PASSWORD[] = "";
constexpr char NTP[] = "";
constexpr char CA[] = "";
} // namespace cfg
