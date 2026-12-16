// Shows the station's picture of today's birds. The same on every board.
#include "board.h"
#include "settings.h"
#include "setup_page.h"
#include "station.h"

namespace {

// Failed tries in a row before the screen says the station is offline.
constexpr int OFFLINE_AFTER = 3;
// And before setup opens, in case the Wi-Fi was renamed: a router takes a few
// minutes to come back from a power cut, and this is longer.
constexpr int SETUP_AFTER = 12;
constexpr uint32_t RETRY_MS = 10000;
constexpr uint32_t SETUP_FOR_MS = 5 * 60000;
constexpr uint8_t QUICK_STARTS_FOR_SETUP = 3;
constexpr uint32_t QUICK_START_MS = 8000;

Settings settings;
uint8_t *picture;
char shownEtag[ETAG_SIZE];
int failures, wifiFailures;
bool showingOffline;

// A message is runs: one pixel's bytes (or 8 pixels, in black and white), then
// how many times it repeats.
void showMessage(const Message &message) {
  const size_t each = board.color ? 2 : 1, size = board.pictureSize();
  size_t at = 0;
  for (const uint8_t *run = message.start; run + each + 2 <= message.end;
       run += each + 2) {
    const uint16_t count = run[each] | (run[each + 1] << 8);
    for (uint16_t i = 0; i < count && at + each <= size; i++, at += each)
      memcpy(picture + at, run, each);
  }
  showPicture(picture);
}

void openSetup(uint32_t giveUpMs) {
  showMessage(board.setup);
  forgetQuickStarts();
  runSetup(settings, giveUpMs);
  ESP.restart();
}

void onAnswer() {
  failures = wifiFailures = 0;
  showingOffline = false;
}

void onFailure(bool wifi) {
  failures++;
  wifiFailures = wifi ? wifiFailures + 1 : 0;
  if (!settings.proven && wifiFailures >= 2) openSetup(0);
  if (wifiFailures >= SETUP_AFTER) openSetup(SETUP_FOR_MS);
  if (failures >= OFFLINE_AFTER && !showingOffline) {
    showMessage(board.offline);
    showingOffline = true;
    shownEtag[0] = '\0';
  }
}

}  // namespace

void setup() {
  Serial.begin(115200);
  const uint8_t quickStarts = countQuickStart();
  picture = static_cast<uint8_t *>(ps_malloc(board.pictureSize()));
  if (!picture) {
    Serial.println("No room for the picture: is PSRAM on?");
    abort();
  }
  startScreen();
  settings = loadSettings();
  if (settings.wifiName.isEmpty() || quickStarts >= QUICK_STARTS_FOR_SETUP)
    openSetup(settings.wifiName.isEmpty() ? 0 : SETUP_FOR_MS);
}

void loop() {
  const Fetched result = fetchPicture(settings, picture, shownEtag);
  if (result != Fetched::NoWifi && !settings.proven) {
    settings.proven = true;
    saveSettings(settings);
  }
  if (result == Fetched::Picture) showPicture(picture);
  if (result == Fetched::Picture || result == Fetched::Unchanged) onAnswer();
  else onFailure(result == Fetched::NoWifi);

  static bool settled = false;
  if (!settled) {
    if (millis() < QUICK_START_MS) delay(QUICK_START_MS - millis());
    forgetQuickStarts();
    settled = true;
  }
  delay(failures > 0 ? RETRY_MS : board.askEveryMs);
}
