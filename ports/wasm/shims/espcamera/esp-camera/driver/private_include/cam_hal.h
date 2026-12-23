// The simulator's stand-in for the esp32-camera driver's private cam_hal.h, which the ESP port's espcamera chip layer
// (ports/espressif/common-hal/espcamera/Camera.c) includes: the camera DMA pipeline's functions its reconfigure calls,
// with the driver's signatures; on a board they restart the ESP32's camera peripheral, here there's none (the format
// and size reach the camera part through the sensor's setters: port/esp_camera_sim.c).
#pragma once
#include "esp_camera.h"
esp_err_t cam_deinit(void);
esp_err_t cam_init(const camera_config_t *config);
esp_err_t cam_config(const camera_config_t *config, framesize_t frame_size, uint16_t sensor_pid);
void cam_stop(void);
void cam_start(void);
