// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "py/obj.h"
#include "common-hal/digitalio/DigitalInOut.h"
#include "shared-bindings/countio/Edge.h"

// countio.Counter for the simulator: the host counts the pin's edges (js/bus.mjs: edgeCount), a discrete
// change as it happens and a square wave's from its frequency, so none is missed between reads; the pin is
// an input, its pull set, through the port's own DigitalInOut (which claims it).
typedef struct {
    mp_obj_base_t base;
    digitalio_digitalinout_obj_t io;
    uint8_t kind;               // 1 rising, 2 falling, 3 both (the host's)
    uint32_t start;             // the host's count when made (or last set)
    mp_int_t base_count;        // the count then
} countio_counter_obj_t;
