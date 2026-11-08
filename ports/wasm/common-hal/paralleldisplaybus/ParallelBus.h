// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// paralleldisplaybus.ParallelBus for the WASM port: an 8-bit parallel display
// bus whose bytes go to the display controller's JS model (hw.parallel_send).
#pragma once

#include "common-hal/digitalio/DigitalInOut.h"

typedef struct {
    mp_obj_base_t base;
    digitalio_digitalinout_obj_t command;
    digitalio_digitalinout_obj_t chip_select;
    digitalio_digitalinout_obj_t reset;
    digitalio_digitalinout_obj_t write;
    digitalio_digitalinout_obj_t read;
    uint8_t data0_pin;
    bool has_reset;
    bool has_read;
} paralleldisplaybus_parallelbus_obj_t;
