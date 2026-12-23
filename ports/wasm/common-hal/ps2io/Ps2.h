// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"

// ps2io.Ps2 for the simulator: a PS/2 port, a keyboard part on its pins (js/devices/ps2_keyboard.mjs) sending scan
// codes and answering commands through the host.
typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *data_pin;
    const mcu_pin_obj_t *clock_pin;
    uint32_t host_id;           // (0: deinitialised)
    uint16_t errors;            // clear_errors's bitmap
} ps2io_ps2_obj_t;
