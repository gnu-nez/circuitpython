// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"

// audiobusio.PDMIn for the simulator: a microphone part, or the page's microphone (hw.audio_record).
typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *clock_pin;
    const mcu_pin_obj_t *data_pin;
    uint32_t sample_rate;
    uint8_t bit_depth;
} audiobusio_pdmin_obj_t;
