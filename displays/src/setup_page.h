// Setup from a phone: the display opens its own Wi-Fi network, and joining it
// brings up a page that asks for the home Wi-Fi and the station's address.
#pragma once

#include <DNSServer.h>
#include <WebServer.h>
#include <WiFi.h>

#include "settings.h"

constexpr char SETUP_NETWORK[] = "Songbook Display";

inline String escapeHtml(const String &text) {
  String out;
  for (const char c : text) {
    if (c == '&') out += "&amp;";
    else if (c == '<') out += "&lt;";
    else if (c == '"') out += "&quot;";
    else out += c;
  }
  return out;
}

// Accepts what people type: "songbook.local", "http://192.168.1.20/".
inline String tidyStationUrl(String url) {
  url.trim();
  if (url.isEmpty()) return DEFAULT_STATION;
  if (url.indexOf("://") < 0) url = "http://" + url;
  while (url.endsWith("/")) url.remove(url.length() - 1);
  return url;
}

// Every page the phone sees: the station's paper, moss and Georgia.
inline constexpr char PAGE_HEAD[] =
    "<!doctype html><html lang=en><meta charset=utf-8>"
    "<meta name=viewport content='width=device-width,initial-scale=1'>"
    "<title>Songbook Display</title><style>"
    "body{font:17px/1.5 Georgia,serif;background:#fbfdf6;color:#0a1d08;"
    "max-width:24rem;margin:2rem auto;padding:0 1.25rem}"
    "h1{color:#1f3d14}"
    "label{display:block;margin:1.25rem 0;font-weight:700}"
    "input,button{font:inherit;box-sizing:border-box;width:100%;"
    "padding:.6rem;margin-top:.3rem;border-radius:.4rem}"
    "input{border:1px solid #9aa596;background:#fff}"
    "button{border:0;background:#1f3d14;color:#fff}"
    "small{font-weight:400;color:#666}"
    "[role=alert]{border-left:4px solid #9c4a34;background:#f6ebe4;"
    "color:#6e2f1f;padding:.6rem .8rem;border-radius:.25rem}</style>";

inline String setupPage(const Settings &s, const String &networks,
                        const String &problem) {
  return String(PAGE_HEAD) + "<h1>Set up this display</h1>" +
         (problem.isEmpty() ? "" : "<p role=alert>" + problem + "</p>") +
         "<form method=post action=/save>"
         "<label>Home Wi-Fi name<input name=wifi list=networks required "
         "maxlength=32 autocapitalize=none autocorrect=off value=\"" +
         escapeHtml(s.wifiName) + "\"><datalist id=networks>" + networks +
         "</datalist><small>2.4 GHz networks only</small></label>"
         "<label>Wi-Fi password<input name=password type=password "
         "maxlength=63></label>"
         "<label>Station address<input name=station autocapitalize=none "
         "autocorrect=off value=\"" +
         escapeHtml(s.stationUrl.isEmpty() ? DEFAULT_STATION : s.stationUrl) +
         "\"><small>What you open on your phone to see your birds at home"
         "</small></label><button>Save</button></form>";
}

// Returns once someone saves new settings, or after `giveUpMs` with nobody
// joined (0 waits forever).
inline void runSetup(const Settings &current, uint32_t giveUpMs) {
  Serial.println("Setup is open");
  WiFi.disconnect();
  WiFi.mode(WIFI_STA);
  String networks;
  const int found = WiFi.scanNetworks();
  for (int i = 0; i < found; i++) {
    if (WiFi.SSID(i).isEmpty()) continue;
    networks += "<option value=\"" + escapeHtml(WiFi.SSID(i)) + "\">";
  }
  WiFi.scanDelete();
  WiFi.mode(WIFI_AP);
  WiFi.softAP(SETUP_NETWORK);
  const String home = "http://" + WiFi.softAPIP().toString() + "/";

  // Every name leads here, which is how phones know to open the page.
  DNSServer names;
  names.start(53, "*", WiFi.softAPIP());
  WebServer web(80);
  bool saved = false;
  web.on("/", HTTP_GET, [&] {
    web.send(200, "text/html", setupPage(current, networks, ""));
  });
  web.on("/save", HTTP_POST, [&] {
    Settings next;
    next.wifiName = web.arg("wifi");
    next.wifiPassword = web.arg("password");
    next.stationUrl = tidyStationUrl(web.arg("station"));
    String problem;
    if (next.wifiName.isEmpty()) problem = "Enter the name of your home Wi-Fi.";
    else if (!next.stationUrl.startsWith("http://"))
      problem = "Use the station's address at home. It starts with http://";
    else if (!next.wifiPassword.isEmpty() && next.wifiPassword.length() < 8)
      problem = "A Wi-Fi password has at least 8 characters.";
    if (!problem.isEmpty()) {
      web.send(400, "text/html", setupPage(next, networks, problem));
      return;
    }
    saveSettings(next);
    web.send(200, "text/html",
             String(PAGE_HEAD) +
                 "<h1>Saved</h1><p>The display is joining your Wi-Fi now, "
                 "and the birds appear in about a minute.</p><p>If it says "
                 "<b>Set up this display</b> again, the Wi-Fi name or password "
                 "was wrong: join <b>Songbook Display</b> and try again.</p>");
    saved = true;
  });
  web.onNotFound([&] {
    web.sendHeader("Location", home);
    web.send(302);
  });
  web.begin();

  uint32_t lastGuest = millis();
  while (!saved) {
    names.processNextRequest();
    web.handleClient();
    if (WiFi.softAPgetStationNum() > 0) lastGuest = millis();
    if (giveUpMs && millis() - lastGuest > giveUpMs) break;
    delay(2);
  }
  // Long enough for the phone to get its answer.
  for (const uint32_t start = millis(); millis() - start < 1500;) {
    web.handleClient();
    delay(2);
  }
}
