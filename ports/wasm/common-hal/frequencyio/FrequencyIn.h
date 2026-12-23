// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "py/obj.h"
#include "common-hal/digitalio/DigitalInOut.h"

// frequencyio.FrequencyIn for the simulator: the host gives the pin's frequency (js/bus.mjs: frequencyIn, a
// square wave's own, or its rising edges over the capture period); paused, it reads 0.
typedef struct {
    mp_obj_base_t base;
    digitalio_digitalinout_obj_t io;
    uint16_t capture_period;    // ms
    bool paused;
} frequencyio_frequencyin_obj_t;
