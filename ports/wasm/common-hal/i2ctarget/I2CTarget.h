// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"

// i2ctarget.I2CTarget for the simulator: the board as an I2C target, a controller part's transactions played to it
// by the host (js/bus.mjs: i2cTargetTransfer).
typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *scl;
    const mcu_pin_obj_t *sda;
    uint32_t host_id;           // the host's (0: deinitialised)
} i2ctarget_i2c_target_obj_t;
