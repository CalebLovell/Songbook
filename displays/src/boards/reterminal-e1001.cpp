// Seeed reTerminal E1001: 7.5" e-ink in four grays, 800 x 480, with a
// battery and three buttons. Its screen is driven by a UC8179.
#include <SPI.h>

#include "../board.h"

extern const uint8_t connectingStart[] asm(
    "_binary_messages_reterminal_e1001_connecting_rle_start");
extern const uint8_t connectingEnd[] asm(
    "_binary_messages_reterminal_e1001_connecting_rle_end");
extern const uint8_t offlineStart[] asm(
    "_binary_messages_reterminal_e1001_offline_rle_start");
extern const uint8_t offlineEnd[] asm(
    "_binary_messages_reterminal_e1001_offline_rle_end");
extern const uint8_t setupStart[] asm(
    "_binary_messages_reterminal_e1001_setup_rle_start");
extern const uint8_t setupEnd[] asm(
    "_binary_messages_reterminal_e1001_setup_rle_end");

const Board board = {
    .width = 800,
    .height = 480,
    .colors = Colors::Gray,
    // Each change is a full redraw, which flashes, and each look costs battery.
    .askEveryMs = 10 * 60000,
    .touch = false,
    .connecting = {connectingStart, connectingEnd},
    .offline = {offlineStart, offlineEnd},
    .setup = {setupStart, setupEnd},
    .buttons = {.home = 3, .left = 5, .right = 4},
    .sleeps = true,
};

namespace {

constexpr int SCK_PIN = 7, MOSI_PIN = 9, CS_PIN = 10, DC_PIN = 11,
              RESET_PIN = 12, BUSY_PIN = 13;
// The SD card shares the screen's wires, and stays out of it while this is high.
constexpr int SD_CS_PIN = 14;
constexpr uint32_t REDRAW_WAIT_MS = 20000;

void command(uint8_t code, std::initializer_list<uint8_t> data = {}) {
  digitalWrite(DC_PIN, LOW);
  digitalWrite(CS_PIN, LOW);
  SPI.transfer(code);
  digitalWrite(DC_PIN, HIGH);
  for (const uint8_t value : data) SPI.transfer(value);
  digitalWrite(CS_PIN, HIGH);
}

// The screen takes a gray as two pictures, one for each of its bits, in which
// 1 is the lighter.
void sendBits(uint8_t code, const uint8_t *pixels, int bit) {
  uint8_t row[100];
  command(code);
  digitalWrite(CS_PIN, LOW);
  for (int y = 0; y < board.height; y++) {
    for (size_t i = 0; i < sizeof(row); i++) {
      const uint16_t eight = pixels[0] << 8 | pixels[1];
      pixels += 2;
      uint8_t bits = 0;
      for (int x = 0; x < 8; x++)
        bits = bits << 1 | (eight >> (14 - 2 * x + bit) & 1);
      row[i] = ~bits;
    }
    SPI.writeBytes(row, sizeof(row));
  }
  digitalWrite(CS_PIN, HIGH);
}

bool waitUntilReady(const char *what) {
  delay(20);
  const uint32_t start = millis();
  while (digitalRead(BUSY_PIN) == LOW) {
    if (millis() - start > REDRAW_WAIT_MS) {
      Serial.printf("The screen is stuck: %s\n", what);
      return false;
    }
    delay(10);
  }
  return true;
}

}  // namespace

void startScreen() {
  pinMode(SD_CS_PIN, OUTPUT);
  digitalWrite(SD_CS_PIN, HIGH);
  pinMode(CS_PIN, OUTPUT);
  digitalWrite(CS_PIN, HIGH);
  pinMode(DC_PIN, OUTPUT);
  pinMode(RESET_PIN, OUTPUT);
  digitalWrite(RESET_PIN, HIGH);
  pinMode(BUSY_PIN, INPUT);
  SPI.begin(SCK_PIN, -1, MOSI_PIN, -1);
}

int pictureBuffers(uint8_t **buffers, int most) {
  int made = 0;
  while (made < most &&
         (buffers[made] = (uint8_t *)ps_calloc(board.pictureSize(), 1)))
    made++;
  return made;
}

// The screen sleeps between pictures, which it keeps without power, and only a
// reset wakes it. So each picture sets it up from scratch.
void showPicture(const uint8_t *pixels) {
  const uint32_t start = millis();
  digitalWrite(RESET_PIN, LOW);
  delay(10);
  digitalWrite(RESET_PIN, HIGH);
  delay(10);
  SPI.beginTransaction(SPISettings(10000000, MSBFIRST, SPI_MODE0));
  if (waitUntilReady("reset")) {
    command(0x01, {0x07, 0x07, 0x3F, 0x3F});  // voltages
    command(0x06, {0x27, 0x27, 0x18, 0x17});  // booster soft start
    command(0x04);                            // power on
    waitUntilReady("power on");
    command(0x00, {0x1F});                    // built-in timing
    command(0x61, {800 >> 8, 800 & 0xFF, 480 >> 8, 480 & 0xFF});
    command(0x50, {0xA9, 0x07});              // border left alone, 1 for white
    // Built-in timings are chosen by temperature. This one is its four grays.
    command(0xE0, {0x02});
    command(0xE5, {0x5F});
    sendBits(0x10, pixels, 0);
    sendBits(0x13, pixels, 1);
    command(0x12);  // redraw
    delay(100);
    const bool drawn = waitUntilReady("redraw");
    command(0x02);  // power off
    waitUntilReady("power off");
    command(0x07, {0xA5});  // sleep
    if (drawn)
      Serial.printf("Drawn in %lu ms\n", (unsigned long)(millis() - start));
  }
  SPI.endTransaction();
}
