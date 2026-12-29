// The home Wi-Fi and station a display was given, kept through power cuts.
#pragma once

#include <Preferences.h>

struct Settings {
  String wifiName, wifiPassword, stationUrl;
  // What the station said it is called, such as "songbook.local": how to know
  // it again after the router gives it a new number.
  String stationName;
  // These have joined the Wi-Fi at least once, so a failure is an outage and
  // not a typing mistake.
  bool proven = false;
};

constexpr char DEFAULT_STATION[] = "http://songbook.local";

inline Settings loadSettings() {
  Preferences store;
  Settings s;
  if (!store.begin("display", true)) return s;
  s.wifiName = store.getString("wifi", "");
  s.wifiPassword = store.getString("password", "");
  s.stationUrl = store.getString("station", DEFAULT_STATION);
  s.stationName = store.getString("name", "");
  s.proven = store.getBool("proven", false);
  store.end();
  return s;
}

inline void saveSettings(const Settings &s) {
  Preferences store;
  store.begin("display", false);
  store.putString("wifi", s.wifiName);
  store.putString("password", s.wifiPassword);
  store.putString("station", s.stationUrl);
  store.putString("name", s.stationName);
  store.putBool("proven", s.proven);
  store.end();
}

// Counts starts that were cut short. Not every board has a spare button, but
// anyone can unplug one.
inline uint8_t countQuickStart() {
  Preferences store;
  store.begin("starts", false);
  const uint8_t starts = store.getUChar("quick", 0) + 1;
  store.putUChar("quick", starts);
  store.end();
  return starts;
}

inline void forgetQuickStarts() {
  Preferences store;
  store.begin("starts", false);
  store.putUChar("quick", 0);
  store.end();
}
