// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once

#include "common-hal/microcontroller/Pin.h"
#include "py/obj.h"

typedef struct {
    mp_obj_base_t base;
    uint32_t frequency;
    uint32_t capacity;  // Number of 512-byte blocks.
    uint8_t num_data;
    uint8_t command;
    uint8_t clock;
    uint8_t data[4];
} sdioio_sdcard_obj_t;
