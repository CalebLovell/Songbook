// Waveshare ESP32-S3-Touch-LCD-4.3B, 800 x 480. Its touch layer isn't used.
#include <Wire.h>
#include <esp_lcd_panel_ops.h>
#include <esp_lcd_panel_rgb.h>

#include <vector>

#include "../board.h"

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
    .color = true,
    .askEveryMs = 60000,
    .offline = {offlineStart, offlineEnd},
    .setup = {setupStart, setupEnd},
};

namespace {

esp_lcd_panel_handle_t screen;

// The backlight and the screen's reset hang off a helper chip (CH422G) that
// takes its settings at these I2C addresses.
void writeHelper(uint8_t address, uint8_t value) {
  Wire.beginTransmission(address);
  Wire.write(value);
  if (Wire.endTransmission() != 0)
    Serial.printf("No answer at I2C address 0x%02X\n", address);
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
  config.timings.pclk_hz = 16000000;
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
  config.num_fbs = 1;
  // Wi-Fi competes for the same memory, and this keeps the picture from drifting.
  config.bounce_buffer_size_px = board.width * 10;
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

  // Start on the page's paper color, so nothing flashes before the birds.
  std::vector<uint16_t> row(board.width, 0xFFFE);
  for (int y = 0; y < board.height; y++)
    esp_lcd_panel_draw_bitmap(screen, 0, y, board.width, y + 1, row.data());
  writeHelper(0x38, SCREEN_ON | TOUCH_ON | BACKLIGHT);
}

void showPicture(const uint8_t *pixels) {
  esp_lcd_panel_draw_bitmap(screen, 0, 0, board.width, board.height, pixels);
}
