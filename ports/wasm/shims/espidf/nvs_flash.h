// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for the ESP-IDF's nvs_flash.h (espidf.erase_nvs()): the simulator has no NVS (the IDF's
// key-value store in flash); port/espidf.c's calls succeed with nothing to erase.
#pragma once
#include "esp_err.h"
esp_err_t nvs_flash_init(void);
esp_err_t nvs_flash_deinit(void);
esp_err_t nvs_flash_erase(void);
