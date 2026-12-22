// What a board without a touch layer does about touches: nothing. A board with
// one has its own of these, which win.
#include "board.h"

__attribute__((weak)) bool readTouch(int &, int &) { return false; }
__attribute__((weak)) void showTapMark(int, int) {}
__attribute__((weak)) void hideTapMark() {}
