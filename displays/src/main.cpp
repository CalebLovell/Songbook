// Shows the station's picture of today's birds. The same on every board.
//
// On a touch screen, a tap or a swipe goes to the station, which answers with
// the screen it leads to. The board never knows what is on a screen: it keeps
// the place the station named, and fetches the places a swipe either way would
// lead to ahead of time, so swiping between views needs no wait.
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

// Left alone this long, a touch screen goes back to the flock, as in the browser.
constexpr uint32_t IDLE_MS = 60000;
// Places a swipe away are fetched once a finger has been off this long.
constexpr uint32_t PREFETCH_AFTER_MS = 400;
// How far a finger has to travel for a swipe rather than a tap.
constexpr int SWIPE_PX = 60;
constexpr char HOME[] = "birds";

// Pictures kept: the one on screen and a swipe either way.
constexpr int MOST_SLOTS = 3;
struct Slot {
  String place;
  char etag[ETAG_SIZE];
  uint32_t fetchedAt;
  uint8_t *pixels;
  bool ok;
};

Settings settings;
Slot slots[MOST_SLOTS];
int slotCount;
// The buffer on screen, which may hold a message rather than a kept picture.
const uint8_t *onScreen;
Slot *shown;
Answer here;
uint32_t lastAsked, lastTouched;
int failures, wifiFailures;
bool showingOffline;

Slot &spareSlot();

// A message is runs: one pixel's bytes (or 8 pixels, in black and white), then
// how many times it repeats. It takes the place of a kept picture.
void showMessage(const Message &m) {
  Slot &slot = spareSlot();
  slot.ok = false;
  const size_t each = board.color ? 2 : 1, size = board.pictureSize();
  size_t at = 0;
  for (const uint8_t *run = m.start; run + each + 2 <= m.end;
       run += each + 2) {
    const uint16_t count = run[each] | (run[each + 1] << 8);
    for (uint16_t i = 0; i < count && at + each <= size; i++, at += each)
      memcpy(slot.pixels + at, run, each);
  }
  showPicture(slot.pixels);
  onScreen = slot.pixels;
  shown = nullptr;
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
  }
}

Slot *slotFor(const String &place) {
  for (int i = 0; i < slotCount; i++)
    if (slots[i].ok && slots[i].place == place) return &slots[i];
  return nullptr;
}

// One not on screen: an empty one, or else the one fetched longest ago.
Slot &spareSlot() {
  Slot *best = nullptr;
  for (int i = 0; i < slotCount; i++) {
    Slot &slot = slots[i];
    if (slot.pixels == onScreen) continue;
    if (!slot.ok) return slot;
    if (!best || slot.fetchedAt < best->fetchedAt) best = &slot;
  }
  return *best;
}

void show(Slot &slot) {
  Serial.printf("Showing %s\n", slot.place.c_str());
  showPicture(slot.pixels);
  onScreen = slot.pixels;
  shown = &slot;
}

Slot *slotWithEtag(const char *etag) {
  for (int i = 0; i < slotCount; i++)
    if (slots[i].ok && strcmp(slots[i].etag, etag) == 0) return &slots[i];
  return nullptr;
}

// Asks for a place, or for where a touch on it leads, and shows the answer
// unless `quietly`. False when the station couldn't be reached.
bool ask(const String &place, const String &touch, bool quietly = false) {
  Slot *kept = touch.isEmpty() ? slotFor(place) : nullptr;
  // A new picture never lands in the buffer on screen: a download cut short
  // would show.
  Slot &slot = kept && kept->pixels != onScreen ? *kept : spareSlot();
  // The pictures an Unchanged answer could mean: the place's own, or for a
  // touch, any kept one, so a touch leading to one shows it without a download.
  String have;
  for (int i = 0; i < slotCount; i++) {
    const Slot &s = slots[i];
    if (!s.ok || (kept ? &s != kept : touch.isEmpty())) continue;
    if (!have.isEmpty()) have += ", ";
    have += s.etag;
  }
  char etag[ETAG_SIZE] = "";
  Answer answer;
  const Fetched result =
      fetchPicture(settings, slot.pixels, have, etag, place, touch, &answer);
  if (result != Fetched::NoWifi && !settings.proven) {
    settings.proven = true;
    saveSettings(settings);
  }
  if (!quietly && !touch.isEmpty()) hideTapMark();
  Slot *now = nullptr;
  if (result == Fetched::Picture) {
    // The place may already be kept elsewhere, from before it changed.
    if (Slot *old = slotFor(answer.place)) old->ok = false;
    now = &slot;
  } else if (result == Fetched::Unchanged) {
    now = slotWithEtag(etag);
  } else {
    slot.ok = false;  // part-written
  }
  if (now) {
    now->place = answer.place;
    strlcpy(now->etag, etag, ETAG_SIZE);
    now->fetchedAt = millis();
    now->ok = true;
  }
  if (!now) {
    if (!quietly) onFailure(result == Fetched::NoWifi);
    return false;
  }
  onAnswer();
  if (quietly) return true;
  here = answer;
  if (now != shown) show(*now);
  return true;
}

void swipe(const char *toward) {
  // A copy: `here` changes below.
  const String target = strcmp(toward, "left") == 0 ? here.left : here.right;
  if (target.isEmpty()) {
    ask(here.place, toward);
    return;
  }
  if (target == here.place) return;  // already at the end
  // Fetched ahead: show it now, then check it's current and learn its neighbors.
  if (Slot *kept = slotFor(target)) {
    show(*kept);
    here = {target, "", ""};
  }
  ask(target, "");
}

void onTap(int x, int y) {
  if (shown) showTapMark(x, y);
  ask(here.place, String("tap.") + x + "." + y);
}

// Turns what the finger did into a tap or a swipe once it lifts.
void readGesture() {
  static bool down;
  static int fromX, fromY, toX, toY;
  int x, y;
  const bool touching = readTouch(x, y);
  if (touching) {
    if (!down) fromX = x, fromY = y;
    toX = x, toY = y;
    down = true;
    lastTouched = millis();
    return;
  }
  if (!down) return;
  down = false;
  lastTouched = millis();
  const int dx = toX - fromX, dy = toY - fromY;
  Serial.printf("Touch from %d,%d to %d,%d\n", fromX, fromY, toX, toY);
  if (abs(dx) < SWIPE_PX && abs(dy) < SWIPE_PX) return onTap(fromX, fromY);
  if (abs(dx) >= abs(dy)) return swipe(dx < 0 ? "left" : "right");
  ask(here.place, dy < 0 ? "up" : "down");
}

// Fetches one place a swipe away, if it isn't kept or is out of date.
void prefetch() {
  // A station that answers with somewhere else (a message, say) would be
  // asked again at once, forever: wait until the next refresh instead.
  static uint32_t pausedAt;
  static bool paused;
  if (paused && millis() - pausedAt < board.askEveryMs) return;
  paused = false;
  for (const String *place : {&here.left, &here.right}) {
    if (place->isEmpty() || *place == here.place) continue;
    Slot *kept = slotFor(*place);
    if (kept && millis() - kept->fetchedAt < board.askEveryMs) continue;
    if (ask(*place, "", true) && !slotFor(*place)) {
      paused = true;
      pausedAt = millis();
    }
    return;
  }
}

}  // namespace

void setup() {
  Serial.begin(115200);
  const uint8_t quickStarts = countQuickStart();
  startScreen();
  uint8_t *buffers[MOST_SLOTS];
  slotCount = pictureBuffers(buffers, board.touch ? MOST_SLOTS : 2);
  if (slotCount < 2) {
    Serial.println("No room for the pictures: is PSRAM on?");
    abort();
  }
  for (int i = 0; i < slotCount; i++) slots[i].pixels = buffers[i];
  // The board starts on its first buffer, blank.
  onScreen = buffers[0];
  settings = loadSettings();
  if (settings.wifiName.isEmpty() || quickStarts >= QUICK_STARTS_FOR_SETUP)
    openSetup(settings.wifiName.isEmpty() ? 0 : SETUP_FOR_MS);
  showMessage(board.connecting);
  here.place = HOME;
}

void loop() {
  static bool settled = false;
  if (board.touch) readGesture();
  // Read after the touch: a touch stamped later than `now` would look a
  // whole clock-wrap old and send the screen straight home.
  const uint32_t now = millis();
  const bool idle = now - lastTouched > PREFETCH_AFTER_MS;
  const bool away = here.place != HOME && !here.place.isEmpty();

  if (board.touch && away && now - lastTouched > IDLE_MS) {
    ask(HOME, "");
    lastAsked = millis();
  } else if (!lastAsked ||
             now - lastAsked > (failures > 0 ? RETRY_MS : board.askEveryMs)) {
    ask(here.place, "");
    lastAsked = millis();
  } else if (board.touch && idle && failures == 0) {
    prefetch();
  }

  if (!settled && millis() > QUICK_START_MS) {
    forgetQuickStarts();
    settled = true;
  }
  delay(board.touch ? 15 : 200);
}
