// Shows the station's picture of today's birds. The same on every board.
//
// On a touch screen, a tap or a swipe goes to the station, which answers with
// the screen it leads to. The board never knows what is on a screen: it keeps
// the place the station named, and fetches the places a swipe either way would
// lead to ahead of time, so swiping between views needs no wait.
#include <driver/rtc_io.h>
#include <esp_sleep.h>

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
// The home network is searched for the station when it goes offline, then after
// twice as many tries each time, up to this many: a battery has to last.
constexpr int SEARCH_EVERY = 48;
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

// A board that sleeps stays up this long after a button, for the next press.
constexpr uint32_t AWAKE_MS = 20000;
constexpr uint32_t HOLD_FOR_SETUP_MS = 2000;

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
// Kept while asleep, unlike everything else here.
RTC_DATA_ATTR int failures, wifiFailures;
RTC_DATA_ATTR bool showingOffline;
// The ETag of the picture on the screen, which outlasts its slot in a sleep.
RTC_DATA_ATTR char shownEtag[ETAG_SIZE];
RTC_DATA_ATTR char sleptAt[3][64];
uint32_t awakeFor = AWAKE_MS;
// Buttons that woke the board, not yet acted on.
uint64_t wokenBy;
// Buttons pressed while a picture was being fetched or drawn.
volatile uint32_t missed;
// The station went missing, and it is time to search for it.
bool searchDue;
// Up long enough that this start doesn't count towards opening setup.
bool settled;

Slot &spareSlot();

// A message is runs: one pixel's bytes (or 8 pixels, in black and white), then
// how many times it repeats. It takes the place of a kept picture.
void showMessage(const Message &m) {
  Slot &slot = spareSlot();
  slot.ok = false;
  const size_t each = board.colors == Colors::Full ? 2 : 1, size = board.pictureSize();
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
  shownEtag[0] = 0;
}

void openSetup(uint32_t giveUpMs) {
  showMessage(board.setup);
  forgetQuickStarts();
  runSetup(settings, giveUpMs);
  ESP.restart();
}

void onAnswer(const Answer &answer) {
  failures = wifiFailures = 0;
  showingOffline = false;
  if (!answer.stationName.isEmpty() &&
      answer.stationName != settings.stationName) {
    settings.stationName = answer.stationName;
    saveSettings(settings);
  }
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
  for (int due = OFFLINE_AFTER; !wifi && due < SEARCH_EVERY; due *= 2)
    if (failures == due) searchDue = true;
  if (!wifi && failures % SEARCH_EVERY == 0) searchDue = true;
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
  strlcpy(shownEtag, slot.etag, ETAG_SIZE);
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
  // On the screen since before a sleep, with no slot holding it any more.
  if (shownEtag[0] && !slotWithEtag(shownEtag)) {
    if (!have.isEmpty()) have += ", ";
    have += shownEtag;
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
  if (result == Fetched::Unchanged && !now && !strcmp(etag, shownEtag)) {
    onAnswer(answer);
    if (!quietly) here = answer;
    return true;
  }
  if (!now) {
    if (!quietly) onFailure(result == Fetched::NoWifi);
    return false;
  }
  onAnswer(answer);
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

void IRAM_ATTR onButton(void *bit) { missed = missed | (uint32_t)bit; }

uint64_t pressed() {
  uint64_t down = 0;
  for (const int pin :
       {board.buttons.home, board.buttons.left, board.buttons.right})
    if (pin >= 0 && digitalRead(pin) == LOW) down |= 1ULL << pin;
  return down;
}

// Acts once every button is up again, so two pressed a moment apart count
// as both.
void readButtons() {
  uint64_t all = wokenBy | missed | pressed();
  wokenBy = 0;
  if (!all) return;
  const uint64_t left = 1ULL << board.buttons.left,
                 right = 1ULL << board.buttons.right, both = left | right;
  uint32_t bothSince = millis();
  while (const uint64_t down = pressed()) {
    all |= down;
    if ((down & both) != both) bothSince = millis();
    if (millis() - bothSince > HOLD_FOR_SETUP_MS) openSetup(SETUP_FOR_MS);
    delay(15);
  }
  delay(30);  // the contacts bounce
  missed = 0;
  Serial.printf("Buttons %llx\n", all);
  if (all == left) ask(here.place, "previous");
  else if (all == right) ask(here.place, "next");
  else if (all != both) ask(HOME, "");
  lastAsked = lastTouched = millis();
  awakeFor = AWAKE_MS;
}

// Off until the next look at the station or a button. Waking starts the
// program again, with only the RTC_DATA_ATTR values kept.
void sleepUntilNext() {
  const String *places[] = {&here.place, &here.left, &here.right};
  for (int i = 0; i < 3; i++)
    strlcpy(sleptAt[i], places[i]->c_str(), sizeof(sleptAt[i]));
  uint64_t wakers = 0;
  for (const int pin :
       {board.buttons.home, board.buttons.left, board.buttons.right}) {
    if (pin < 0) continue;
    wakers |= 1ULL << pin;
    rtc_gpio_pullup_en((gpio_num_t)pin);
    rtc_gpio_pulldown_dis((gpio_num_t)pin);
  }
  if (wakers) {
    // Keeps the pull-ups working.
    esp_sleep_pd_config(ESP_PD_DOMAIN_RTC_PERIPH, ESP_PD_OPTION_ON);
    esp_sleep_enable_ext1_wakeup(wakers, ESP_EXT1_WAKEUP_ANY_LOW);
  }
  esp_sleep_enable_timer_wakeup(board.askEveryMs * 1000ULL);
  Serial.println("Asleep");
  Serial.flush();
  WiFi.disconnect(true);
  esp_deep_sleep_start();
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
  const esp_sleep_wakeup_cause_t woke = esp_sleep_get_wakeup_cause();
  const bool slept = woke == ESP_SLEEP_WAKEUP_TIMER ||
                     woke == ESP_SLEEP_WAKEUP_EXT1;
  // Waking isn't someone switching it off and on.
  const uint8_t quickStarts = slept ? 0 : countQuickStart();
  settled = slept;
  for (const int pin :
       {board.buttons.home, board.buttons.left, board.buttons.right}) {
    if (pin < 0) continue;
    rtc_gpio_deinit((gpio_num_t)pin);
    pinMode(pin, INPUT_PULLUP);
    attachInterruptArg(pin, onButton, (void *)(1UL << pin), FALLING);
  }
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
  here.place = HOME;
  if (woke == ESP_SLEEP_WAKEUP_EXT1) {
    wokenBy = esp_sleep_get_ext1_wakeup_status();
    here = {sleptAt[0], sleptAt[1], sleptAt[2]};
  } else if (slept) {
    awakeFor = 0;  // back to the flock, then straight back to sleep
  } else {
    showMessage(board.connecting);
  }
}

void loop() {
  const bool buttons = board.buttons.home >= 0;
  if (board.touch) readGesture();
  if (buttons) readButtons();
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

  if (searchDue) {
    searchDue = false;
    if (searchForStation(settings)) {
      saveSettings(settings);
      ask(here.place, "");
      lastAsked = millis();
    }
  }

  if (!settled && millis() > QUICK_START_MS) {
    forgetQuickStarts();
    settled = true;
  }
  // A few tries in a row settle whether the station is there, then it can wait.
  if (board.sleeps && settled && lastAsked &&
      (failures == 0 || showingOffline) && millis() - lastTouched >= awakeFor)
    sleepUntilNext();
  delay(board.touch || buttons ? 15 : 200);
}
