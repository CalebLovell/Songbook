// What a board has to provide. Everything else is shared, so supporting a new
// screen is one file in boards/ and a section in platformio.ini.
#pragma once

#include <Arduino.h>

// A picture built into the firmware, from scripts/render-display-messages.ts.
struct Message {
  const uint8_t *start, *end;
};

// The pins of the buttons, each low while pressed, or -1 for none. Left and
// right step between views. Held together, they open setup.
struct Buttons {
  int home = -1, left = -1, right = -1;
};

// The pictures a screen can show, as the station sends them. Rows of the last
// two are padded to whole bytes, the first pixel in the high bits.
enum class Colors {
  Full,  // two bytes a pixel: RGB565, low byte first
  Gray,  // two bits a pixel, from 0 for white to 3 for black
  Ink,   // one bit a pixel, 1 for black
};

struct Board {
  int width, height;
  Colors colors;
  uint32_t askEveryMs;
  // Boards with a touch layer pass on taps and swipes; the rest only show.
  bool touch;
  // From power-up until the first picture arrives.
  Message connecting;
  Message offline, setup;
  Buttons buttons = {};
  // For a battery and a screen that keeps its picture without power: the board
  // is off between looks at the station, until the next or a button.
  bool sleeps = false;

  size_t pictureSize() const {
    if (colors == Colors::Full) return width * height * 2;
    return (colors == Colors::Gray ? (width + 3) / 4 : (width + 7) / 8) *
           height;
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
// Where a finger is on the screen, while one is. This and the two below are
// only for boards with `touch`.
bool readTouch(int &x, int &y);
// A small mark where a tap landed, shown while the station draws what it
// opens, and taken off again if the tap led nowhere.
void showTapMark(int x, int y);
void hideTapMark();
