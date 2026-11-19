// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// espidf's chip layer for the simulator, as the ESP port's (ports/espressif/common-hal/espidf).
#pragma once
#include "esp_err.h"
void cp_check_esp_error(esp_err_t err);
