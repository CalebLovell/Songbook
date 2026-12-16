// What a board has to provide. Everything else is shared, so supporting a new
// screen is one file in boards/ and a section in platformio.ini.
#pragma once

#include <Arduino.h>

// A picture built into the firmware, from scripts/render-display-messages.ts.
struct Message {
  const uint8_t *start, *end;
};

struct Board {
  int width, height;
  // Color is two bytes a pixel (RGB565, low byte first). Otherwise it is one
  // bit a pixel, 1 for black, high bit first, each row padded to whole bytes.
  bool color;
  uint32_t askEveryMs;
  Message offline, setup;

  size_t pictureSize() const {
    return color ? width * height * 2 : (width + 7) / 8 * height;
  }
};

extern const Board board;

void startScreen();
void showPicture(const uint8_t *pixels);
