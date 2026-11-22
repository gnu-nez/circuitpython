// The simulator's stand-in for ESP-IDF's driver/ledc.h, which the esp32-camera driver's esp_camera.h includes for its
// configuration's LEDC fields (the camera's master clock: the simulator's is a pwmio.PWMOut, as the ESP chip layer's).
#pragma once
typedef int ledc_timer_t;
typedef int ledc_channel_t;
#define LEDC_TIMER_0 0
#define LEDC_CHANNEL_0 0
