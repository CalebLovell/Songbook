// Joining Wi-Fi and asking the station for a picture of this screen's size.
#pragma once

#include <Arduino.h>
#include <ESPmDNS.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <miniz.h>  // the inflater in ROM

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

// One answer from the station: which place it shows, and where a swipe either
// way leads, so those can be fetched ahead.
struct Answer {
  String place, left, right;
};

constexpr size_t INFLATE_STEP = 8192;

// Inflates a raw-deflated picture from the station straight into `picture`.
// True only when it comes to exactly `size` bytes.
inline bool inflatePicture(Stream &in, int length, uint8_t *picture,
                           size_t size) {
  static tinfl_decompressor inflater;
  static uint8_t chunk[4096];
  tinfl_init(&inflater);
  size_t have = 0, at = 0, out = 0;
  while (true) {
    if (at == have && length > 0) {
      const size_t want = min((size_t)length, sizeof(chunk));
      have = in.readBytes(chunk, want);
      at = 0;
      if (have == 0) return false;
      length -= have;
    }
    // A little at a time: the screen reads the same memory, and a burst of
    // writes starves it and shakes the picture.
    size_t inSize = have - at, outSize = min(size - out, INFLATE_STEP);
    const tinfl_status status = tinfl_decompress(
        &inflater, chunk + at, &inSize, picture, picture + out, &outSize,
        TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF |
            (length > 0 ? TINFL_FLAG_HAS_MORE_INPUT : 0));
    at += inSize;
    out += outSize;
    if (status == TINFL_STATUS_DONE) return out == size;
    if (status < 0 || (status == TINFL_STATUS_NEEDS_MORE_INPUT && length <= 0))
      return false;
    if (status == TINFL_STATUS_HAS_MORE_OUTPUT) {
      if (out == size) return false;  // too big
      delay(1);
    }
  }
}

// Fills `picture` when the station sends one, writing into it as it arrives:
// on failure what it holds is no use. `kept` lists the ETags of pictures the
// board already has (If-None-Match); an answer of one of them is Unchanged,
// and `etag` says which. `place` and `touch` are passed as they are; the
// station knows what they mean.
inline Fetched fetchPicture(const Settings &s, uint8_t *picture,
                            const String &kept, char *etag,
                            const String &place = "", const String &touch = "",
                            Answer *answer = nullptr) {
  if (!joinWifi(s)) return Fetched::NoWifi;
  const size_t size = board.pictureSize();
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(15000);
  String url = findStation(s.stationUrl) + "/api/display?format=deflate" +
               "&width=" + board.width + "&height=" + board.height +
               "&colors=" + (board.colors == Colors::Full ? "color"
                                : board.colors == Colors::Gray ? "gray" : "ink");
  if (!place.isEmpty()) url += "&place=" + place;
  if (!touch.isEmpty()) url += "&touch=" + touch;
  if (!http.begin(url)) return Fetched::NoStation;
  const char *wanted[] = {"ETag", "X-Display-Place", "X-Display-Left",
                          "X-Display-Right"};
  http.collectHeaders(wanted, 4);
  if (!kept.isEmpty()) http.addHeader("If-None-Match", kept);
  const uint32_t started = millis();
  const int status = http.GET();
  Fetched result = Fetched::NoStation;
  if (status == HTTP_CODE_NOT_MODIFIED) {
    result = Fetched::Unchanged;
  } else if (status == HTTP_CODE_OK && http.getSize() > 0 &&
             inflatePicture(*http.getStreamPtr(), http.getSize(), picture,
                            size)) {
    result = Fetched::Picture;
  }
  Serial.printf("The station answered %d for %s %s (%d bytes, %lu ms)\n",
                status, place.c_str(), touch.c_str(), http.getSize(),
                (unsigned long)(millis() - started));
  if (result == Fetched::Picture || result == Fetched::Unchanged) {
    strlcpy(etag, http.header("ETag").c_str(), ETAG_SIZE);
    if (answer) {
      answer->place = http.header("X-Display-Place");
      answer->left = http.header("X-Display-Left");
      answer->right = http.header("X-Display-Right");
    }
  }
  http.end();
  return result;
}
