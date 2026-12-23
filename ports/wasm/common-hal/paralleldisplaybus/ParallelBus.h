// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// paralleldisplaybus.ParallelBus for the WASM port: an 8-bit parallel display
// bus whose bytes go to the display controller's JS model (hw.parallel_send).
#pragma once

#include "common-hal/digitalio/DigitalInOut.h"
#include "shared-module/displayio/lifetime.h"

// The data pins must be a contiguous group selected by data0 (as atmel-samd's).
#define PARALLELDISPLAYBUS_REQUIRES_DATA0

typedef struct {
    mp_obj_base_t base;
    displayio_bus_lifetime_t bus_lifetime;
    digitalio_digitalinout_obj_t command;
    digitalio_digitalinout_obj_t chip_select;
    digitalio_digitalinout_obj_t reset;
    digitalio_digitalinout_obj_t write;
    digitalio_digitalinout_obj_t read;
    uint8_t data0_pin;
    bool has_reset;
    bool has_read;
    bool deinited;
} paralleldisplaybus_parallelbus_obj_t;
