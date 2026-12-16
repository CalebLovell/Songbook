// Joining Wi-Fi and asking the station for a picture of this screen's size.
#pragma once

#include <Arduino.h>
#include <ESPmDNS.h>
#include <HTTPClient.h>
#include <WiFi.h>

#include "board.h"
#include "settings.h"

enum class Fetched { Picture, Unchanged, NoWifi, NoStation };

constexpr size_t ETAG_SIZE = 40;

inline bool joinWifi(const Settings &s, uint32_t waitMs = 20000) {
  if (WiFi.status() == WL_CONNECTED) return true;
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.begin(s.wifiName.c_str(), s.wifiPassword.c_str());
  const uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - start > waitMs) {
      Serial.println("Wi-Fi did not connect");
      // Otherwise the next try is refused because this one is still going.
      WiFi.disconnect();
      return false;
    }
    delay(100);
  }
  return true;
}

// Names ending in .local are looked up on the local network, not over DNS.
inline String findStation(const String &url) {
  const int from = url.indexOf("://") + 3;
  int to = from;
  while (to < (int)url.length() && url[to] != ':' && url[to] != '/') to++;
  String host = url.substring(from, to);
  if (!host.endsWith(".local")) return url;
  static bool listening = MDNS.begin("songbook-display");
  if (!listening) return url;
  const IPAddress address =
      MDNS.queryHost(host.substring(0, host.length() - 6), 3000);
  if (address == IPAddress()) return url;
  return url.substring(0, from) + address.toString() + url.substring(to);
}

// Fills `picture` completely, or leaves the screen's copy alone:
// a short download is a failure, and `etag` only moves on once all of it is in.
inline Fetched fetchPicture(const Settings &s, uint8_t *picture, char *etag) {
  if (!joinWifi(s)) return Fetched::NoWifi;
  const size_t size = board.pictureSize();
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(15000);
  const String url = findStation(s.stationUrl) + "/api/display?format=raw" +
                     "&width=" + board.width + "&height=" + board.height +
                     "&colors=" + (board.color ? "color" : "ink");
  if (!http.begin(url)) return Fetched::NoStation;
  const char *wanted[] = {"ETag"};
  http.collectHeaders(wanted, 1);
  if (etag[0]) http.addHeader("If-None-Match", etag);
  const int status = http.GET();
  Serial.printf("The station answered %d\n", status);
  Fetched result = Fetched::NoStation;
  if (status == HTTP_CODE_NOT_MODIFIED) {
    result = Fetched::Unchanged;
  } else if (status == HTTP_CODE_OK && http.getSize() == (int)size &&
             http.getStreamPtr()->readBytes(picture, size) == size) {
    strlcpy(etag, http.header("ETag").c_str(), ETAG_SIZE);
    result = Fetched::Picture;
  }
  http.end();
  return result;
}
