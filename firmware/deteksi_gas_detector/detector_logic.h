#pragma once
#include <stdint.h>

// Prototype thresholds from the team's original sketch. ADC != ppm.
// Bench-only; these values are not evidence of gas concentration or fire safety.
namespace detector {
constexpr int GAS_MARGIN = 150, FLAME_LIMIT = 1500, HYST = 30;
constexpr int CONFIRM = 3, STABLE = 40, RAIL_MARGIN = 5;
enum Health { UNKNOWN, WARMING, READY, FAULT };
inline const char* name(Health h) {
  return h == READY ? "ready" : h == WARMING ? "warming" : h == FAULT ? "fault" : "unknown";
}
struct Channel {
  bool active = false;
  int hits = 0, rail = 0, healthy = 0, count = 0, low = 4095, high = 0;
  Health health = UNKNOWN;
  int value = 0;
  void sample(int raw, bool warming, bool configured, int threshold, bool highDanger) {
    value = raw;
    const bool bad = raw <= RAIL_MARGIN || raw >= 4095 - RAIL_MARGIN;
    rail = bad ? (rail < CONFIRM ? rail + 1 : rail) : 0;
    if (bad) {
      healthy = count = hits = 0; low = 4095; high = 0;
      health = (health == FAULT || rail >= CONFIRM) ? FAULT : UNKNOWN;
      active = false;
      return;
    }
    if (healthy < CONFIRM) ++healthy;
    if (count == 0 || raw < low - HYST || raw > high + HYST || high - low > HYST) {
      count = 1; low = high = raw;
    } else {
      if (raw < low) low = raw;
      if (raw > high) high = raw;
      if (count < STABLE) ++count;
    }
    // Do not flap fault/unknown on an occasional non-rail reading. Recover only after stable non-rail samples.
    if (health == FAULT && !stable()) { active = false; hits = 0; return; }
    if (warming || !configured || healthy < CONFIRM) {
      health = warming ? WARMING : UNKNOWN;
      active = false; hits = 0;
      return;
    }
    health = READY;
    bool hit = highDanger ? raw > threshold : raw < threshold;
    bool clear = highDanger ? raw <= threshold - HYST : raw >= threshold + HYST;
    if (hit) {
      if (hits < CONFIRM) ++hits;
      if (hits >= CONFIRM) active = true;
    } else {
      hits = 0;
      if (clear) active = false;
    }
  }
  bool stable() const { return count >= STABLE && healthy >= CONFIRM && high - low <= HYST; }
};
} // namespace detector
