// Joining Wi-Fi and asking the station for a picture of this screen's size.
#pragma once

#include <Arduino.h>
#include <ESPmDNS.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <lwip/sockets.h>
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

// Where the name or number sits in "http://songbook.local:80".
struct HostPart {
  int from, to;
};

inline HostPart hostPart(const String &url) {
  HostPart part;
  part.from = part.to = url.indexOf("://") + 3;
  while (part.to < (int)url.length() && url[part.to] != ':' &&
         url[part.to] != '/')
    part.to++;
  return part;
}

inline String withHost(const String &url, const String &host) {
  const HostPart part = hostPart(url);
  return url.substring(0, part.from) + host + url.substring(part.to);
}

// Names ending in .local are looked up on the local network, not over DNS.
// 0.0.0.0 when nothing answers.
inline IPAddress lookUp(const String &name) {
  static bool listening = MDNS.begin("songbook-display");
  if (!listening) return IPAddress();
  return MDNS.queryHost(name.substring(0, name.length() - 6), 3000);
}

inline String findStation(const String &url) {
  const HostPart part = hostPart(url);
  const String host = url.substring(part.from, part.to);
  if (!host.endsWith(".local")) return url;
  const IPAddress address = lookUp(host);
  return address == IPAddress() ? url : withHost(url, address.toString());
}

// Whether the station called `name` answers at `url`; any station will do when
// the name was never learned.
inline bool isStation(const String &url, const String &name) {
  HTTPClient http;
  http.setConnectTimeout(1500);
  http.setTimeout(3000);
  if (!http.begin(url + "/api/address")) return false;
  bool found = false;
  // Anything else on the network may answer too, with a page of any size.
  if (http.GET() == HTTP_CODE_OK && http.getSize() > 0 &&
      http.getSize() <= 256) {
    const String said = http.getString();
    found = name.isEmpty()
                ? said.startsWith("{\"name\":") && said.indexOf(".local\"") > 0
                : said.indexOf("\"name\":\"" + name + "\"") >= 0;
  }
  http.end();
  return found;
}

// How many addresses are tried at once: lwIP has 16 sockets for everything.
constexpr int KNOCKS = 8;
constexpr uint32_t KNOCK_MS = 400;
// A home network is 254 addresses, or 1,022 behind some mesh routers. A bigger
// one is searched only around this display's own address.
constexpr uint32_t MOST_ADDRESSES = 1024;

// Marks which of `count` addresses from `first` accept a connection on `port`.
inline void knock(uint32_t first, int count, uint16_t port, bool *open) {
  int socks[KNOCKS];
  for (int i = 0; i < count; i++) {
    open[i] = false;
    socks[i] = lwip_socket(AF_INET, SOCK_STREAM, 0);
    if (socks[i] < 0) continue;
    lwip_fcntl(socks[i], F_SETFL, lwip_fcntl(socks[i], F_GETFL, 0) | O_NONBLOCK);
    sockaddr_in to = {};
    to.sin_family = AF_INET;
    to.sin_port = htons(port);
    to.sin_addr.s_addr = htonl(first + i);
    lwip_connect(socks[i], (sockaddr *)&to, sizeof(to));
  }
  delay(KNOCK_MS);
  for (int i = 0; i < count; i++) {
    if (socks[i] < 0) continue;
    fd_set writable;
    FD_ZERO(&writable);
    FD_SET(socks[i], &writable);
    timeval now = {};
    int problem = 1;
    socklen_t size = sizeof(problem);
    open[i] = lwip_select(socks[i] + 1, nullptr, &writable, nullptr, &now) > 0 &&
              lwip_getsockopt(socks[i], SOL_SOCKET, SO_ERROR, &problem, &size) == 0 &&
              problem == 0;
    lwip_close(socks[i]);
  }
}

// Finds a station the router moved: by its name, then by asking every address
// on the home network, which takes up to a minute. Changes `s` when it does.
inline bool searchForStation(Settings &s) {
  if (WiFi.status() != WL_CONNECTED) return false;
  const HostPart part = hostPart(s.stationUrl);
  const String host = s.stationUrl.substring(part.from, part.to);
  String name = s.stationName;
  if (name.isEmpty() && host.endsWith(".local")) name = host;
  if (!name.isEmpty()) {
    const IPAddress address = lookUp(name);
    const String url = withHost(s.stationUrl, address.toString());
    if (address != IPAddress() && isStation(url, name)) {
      s.stationUrl = url;
      return true;
    }
  }
  const String port = s.stationUrl.substring(part.to);
  const uint16_t number = port.startsWith(":") ? port.substring(1).toInt() : 80;
  const uint32_t own = ntohl((uint32_t)WiFi.localIP());
  uint32_t mask = ntohl((uint32_t)WiFi.subnetMask());
  if (~mask >= MOST_ADDRESSES) mask = 0xFFFFFF00;
  const uint32_t last = own | ~mask;
  Serial.println("Looking for the station on the home network");
  for (uint32_t first = (own & mask) + 1; first < last; first += KNOCKS) {
    const int count = min((uint32_t)KNOCKS, last - first);
    bool open[KNOCKS];
    knock(first, count, number, open);
    for (int i = 0; i < count; i++) {
      if (!open[i]) continue;
      const String url =
          withHost(s.stationUrl, IPAddress(htonl(first + i)).toString());
      if (!isStation(url, name)) continue;
      Serial.printf("The station is now at %s\n", url.c_str());
      s.stationUrl = url;
      return true;
    }
  }
  return false;
}

// One answer from the station: which place it shows, and where a swipe either
// way leads, so those can be fetched ahead.
struct Answer {
  String place, left, right;
  // Empty from a station older than the header.
  String stationName;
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
                          "X-Display-Right", "X-Station-Name"};
  http.collectHeaders(wanted, 5);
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
      answer->stationName = http.header("X-Station-Name");
    }
  }
  http.end();
  return result;
}
