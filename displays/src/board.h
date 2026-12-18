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
  // Boards with a touch layer pass on taps and swipes; the rest only show.
  bool touch;
  // From power-up until the first picture arrives.
  Message connecting;
  Message offline, setup;

  size_t pictureSize() const {
    return color ? width * height * 2 : (width + 7) / 8 * height;
  }
};

extern const Board board;

void startScreen();
// Room for pictures, each `pictureSize()` long, up to `most`; returns how many.
// An RGB screen hands out its own frame buffers, so showing one of them is a
// switch rather than a copy: copying a whole picture while the screen reads
// the same memory tears it.
int pictureBuffers(uint8_t **buffers, int most);
// `pixels` is one of the buffers above.
void showPicture(const uint8_t *pixels);
// Where a finger is on the screen, while one is. Only boards with `touch`.
bool readTouch(int &x, int &y);
// A small mark where a tap landed, shown while the station draws what it
// opens, and taken off again if the tap led nowhere.
void showTapMark(int x, int y);
void hideTapMark();
