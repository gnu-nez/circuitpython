// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for the ESP-IDF's esp_err.h, for CircuitPython's own espidf binding
// (ports/espressif/bindings/espidf): esp_err_t and the codes the ESP port's errors name, with the IDF's values.
#pragma once
#include <stdint.h>
typedef int esp_err_t;
#define ESP_OK                      0
#define ESP_FAIL                    -1
#define ESP_ERR_NO_MEM              0x101
#define ESP_ERR_INVALID_ARG         0x102
#define ESP_ERR_INVALID_STATE       0x103
#define ESP_ERR_INVALID_SIZE        0x104
#define ESP_ERR_NOT_FOUND           0x105
#define ESP_ERR_NOT_SUPPORTED       0x106
#define ESP_ERR_TIMEOUT             0x107
#define ESP_ERR_INVALID_RESPONSE    0x108
#define ESP_ERR_INVALID_CRC         0x109
#define ESP_ERR_INVALID_VERSION     0x10A
#define ESP_ERR_INVALID_MAC         0x10B
// (The groups' bases, as the ESP port's raise_esp_error tests them: ESP-IDF's esp_err.h and esp_now.h at the commit
// CircuitPython 10.3.2 pinned, 2b900d12, the same in 11.0.1's cb733171.)
#define ESP_ERR_WIFI_BASE           0x3000
#define ESP_ERR_MESH_BASE           0x4000
#define ESP_ERR_FLASH_BASE          0x6000
#define ESP_ERR_ESPNOW_BASE         (ESP_ERR_WIFI_BASE + 100)
// (The IDF's aborts on an error; the simulator's IDF calls return ESP_OK.)
#define ESP_ERROR_CHECK(x) do { esp_err_t err_rc_ = (x); (void)err_rc_; } while (0)
