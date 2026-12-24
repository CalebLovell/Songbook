// Waveshare ESP32-S3-Touch-LCD-4.3B, 800 x 480, with a GT911 touch layer.
#include <Wire.h>
#include <esp_lcd_panel_ops.h>
#include <esp_lcd_panel_rgb.h>


#include "../board.h"

extern const uint8_t connectingStart[] asm(
    "_binary_messages_waveshare_4_3_connecting_rle_start");
extern const uint8_t connectingEnd[] asm(
    "_binary_messages_waveshare_4_3_connecting_rle_end");
extern const uint8_t offlineStart[] asm(
    "_binary_messages_waveshare_4_3_offline_rle_start");
extern const uint8_t offlineEnd[] asm(
    "_binary_messages_waveshare_4_3_offline_rle_end");
extern const uint8_t setupStart[] asm(
    "_binary_messages_waveshare_4_3_setup_rle_start");
extern const uint8_t setupEnd[] asm(
    "_binary_messages_waveshare_4_3_setup_rle_end");

const Board board = {
    .width = 800,
    .height = 480,
    .colors = Colors::Full,
    .askEveryMs = 60000,
    .touch = true,
    .connecting = {connectingStart, connectingEnd},
    .offline = {offlineStart, offlineEnd},
    .setup = {setupStart, setupEnd},
};

namespace {

constexpr int FRAME_BUFFERS = 3;
esp_lcd_panel_handle_t screen;
uint16_t *frames[FRAME_BUFFERS];
uint16_t *onScreen;
uint8_t touchAddress;
// The touch layer's own idea of the screen's size, if it differs.
int touchWidth = 800, touchHeight = 480;

// The backlight and the screen's reset hang off a helper chip (CH422G) that
// takes its settings at these I2C addresses.
void writeHelper(uint8_t address, uint8_t value) {
  Wire.beginTransmission(address);
  Wire.write(value);
  if (Wire.endTransmission() != 0)
    Serial.printf("No answer at I2C address 0x%02X\n", address);
}

bool readRegisters(uint16_t reg, uint8_t *into, size_t count) {
  Wire.beginTransmission(touchAddress);
  Wire.write(reg >> 8);
  Wire.write(reg & 0xFF);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(touchAddress, count) != count) return false;
  for (size_t i = 0; i < count; i++) into[i] = Wire.read();
  return true;
}

void writeRegister(uint16_t reg, uint8_t value) {
  Wire.beginTransmission(touchAddress);
  Wire.write(reg >> 8);
  Wire.write(reg & 0xFF);
  Wire.write(value);
  Wire.endTransmission();
}

// The GT911 answers at one of two addresses, depending on how it woke up.
void startTouch() {
  for (uint8_t address : {0x5D, 0x14}) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      touchAddress = address;
      break;
    }
  }
  if (!touchAddress) {
    Serial.println("No touch layer found");
    return;
  }
  uint8_t size[4];
  if (readRegisters(0x8048, size, 4)) {
    const int width = size[0] | (size[1] << 8), height = size[2] | (size[3] << 8);
    if (width > 0 && height > 0) touchWidth = width, touchHeight = height;
  }
  Serial.printf("Touch layer at 0x%02X, %d x %d\n", touchAddress, touchWidth,
                touchHeight);
}

}  // namespace

void startScreen() {
  constexpr uint8_t BACKLIGHT = 1 << 2, SCREEN_ON = 1 << 3, TOUCH_ON = 1 << 1;
  Wire.begin(8, 9);
  writeHelper(0x24, 0x01);  // its pins are outputs
  writeHelper(0x38, 0);
  delay(10);
  writeHelper(0x38, SCREEN_ON | TOUCH_ON);
  delay(100);

  esp_lcd_rgb_panel_config_t config = {};
  config.clk_src = LCD_CLK_SRC_DEFAULT;
  config.timings.pclk_hz = 14000000;
  config.timings.h_res = board.width;
  config.timings.v_res = board.height;
  config.timings.hsync_pulse_width = 4;
  config.timings.hsync_back_porch = 8;
  config.timings.hsync_front_porch = 8;
  config.timings.vsync_pulse_width = 4;
  config.timings.vsync_back_porch = 8;
  config.timings.vsync_front_porch = 8;
  config.timings.flags.pclk_active_neg = true;
  config.data_width = 16;
  config.bits_per_pixel = 16;
  config.num_fbs = FRAME_BUFFERS;
  // Wi-Fi keeps its buffers in the same memory as the picture, so the screen
  // reads through a large stage in internal memory and a slightly slower clock
  // to ride out downloads without flashing.
  config.bounce_buffer_size_px = board.width * 40;
  config.hsync_gpio_num = GPIO_NUM_46;
  config.vsync_gpio_num = GPIO_NUM_3;
  config.de_gpio_num = GPIO_NUM_5;
  config.pclk_gpio_num = GPIO_NUM_7;
  config.disp_gpio_num = GPIO_NUM_NC;
  const int colors[16] = {14, 38, 18, 17, 10,       // blue
                          39, 0,  45, 48, 47, 21,   // green
                          1,  2,  42, 41, 40};      // red
  for (int i = 0; i < 16; i++)
    config.data_gpio_nums[i] = static_cast<gpio_num_t>(colors[i]);
  config.flags.fb_in_psram = true;
  ESP_ERROR_CHECK(esp_lcd_new_rgb_panel(&config, &screen));
  ESP_ERROR_CHECK(esp_lcd_panel_reset(screen));
  ESP_ERROR_CHECK(esp_lcd_panel_init(screen));

  ESP_ERROR_CHECK(esp_lcd_rgb_panel_get_frame_buffer(
      screen, FRAME_BUFFERS, reinterpret_cast<void **>(&frames[0]),
      reinterpret_cast<void **>(&frames[1]),
      reinterpret_cast<void **>(&frames[2])));
  // Start on the page's paper color, so nothing flashes before the birds.
  for (uint16_t *frame : frames)
    for (int i = 0; i < board.width * board.height; i++) frame[i] = 0xFFFE;
  showPicture(reinterpret_cast<uint8_t *>(frames[0]));
  writeHelper(0x38, SCREEN_ON | TOUCH_ON | BACKLIGHT);
  delay(50);
  startTouch();
}

int pictureBuffers(uint8_t **buffers, int most) {
  const int count = min(most, FRAME_BUFFERS);
  for (int i = 0; i < count; i++)
    buffers[i] = reinterpret_cast<uint8_t *>(frames[i]);
  return count;
}

void showPicture(const uint8_t *pixels) {
  // A frame buffer is only written back from the cache and switched to.
  onScreen = reinterpret_cast<uint16_t *>(const_cast<uint8_t *>(pixels));
  esp_lcd_panel_draw_bitmap(screen, 0, 0, board.width, board.height, pixels);
}

bool readTouch(int &x, int &y) {
  static bool down;
  static int lastX, lastY;
  static uint32_t heardAt;
  if (!touchAddress) return false;
  uint8_t status;
  if (readRegisters(0x814E, &status, 1) && (status & 0x80)) {
    heardAt = millis();
    const int points = status & 0x0F;
    uint8_t point[4];
    down = points > 0 && readRegisters(0x8150, point, 4);
    if (down) {
      lastX = (point[0] | (point[1] << 8)) * board.width / touchWidth;
      lastY = (point[2] | (point[3] << 8)) * board.height / touchHeight;
    }
    writeRegister(0x814E, 0);
  } else if (down && millis() - heardAt > 200) {
    // A lift it never reported.
    down = false;
  }
  x = lastX, y = lastY;
  return down;
}

namespace {
constexpr int MARK = 14;
uint16_t underMark[MARK * MARK];
int markX = -1, markY;

// Copies a square between the picture on screen and `square`, either way.
void copySquare(uint16_t *square, bool fromScreen) {
  for (int dy = 0; dy < MARK; dy++) {
    uint16_t *row = onScreen + (markY + dy) * board.width + markX;
    if (fromScreen) memcpy(square + dy * MARK, row, MARK * 2);
    else memcpy(row, square + dy * MARK, MARK * 2);
  }
  esp_lcd_panel_draw_bitmap(screen, 0, 0, board.width, board.height, onScreen);
}
}  // namespace

void showTapMark(int x, int y) {
  if (!onScreen) return;
  hideTapMark();
  markX = constrain(x - MARK / 2, 0, board.width - MARK);
  markY = constrain(y - MARK / 2, 0, board.height - MARK);
  uint16_t mark[MARK * MARK];
  copySquare(underMark, true);
  for (int i = 0; i < MARK * MARK; i++) {
    const float cx = i % MARK - (MARK - 1) / 2.0f, cy = i / MARK - (MARK - 1) / 2.0f;
    // --moss, as RGB565, in a circle over what's already there.
    mark[i] = cx * cx + cy * cy <= (MARK / 2) * (MARK / 2) ? 0x21C2 : underMark[i];
  }
  copySquare(mark, false);
}

void hideTapMark() {
  if (markX < 0 || !onScreen) return;
  copySquare(underMark, false);
  markX = -1;
}
