// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/busio/I2C.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// I2C.h — I2C whose other end is the host's device models (I2C.c).
#pragma once

#include "common-hal/microcontroller/Pin.h"
#include "py/obj.h"
#include <stdint.h>
#include <stdbool.h>

typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *scl;
    const mcu_pin_obj_t *sda;
    uint32_t frequency;
    bool has_lock;
    bool deinited;
    int port;               // (the I2C peripheral's number, as the ESP port's: espcamera's chip layer copies it to the
                            // camera's configuration; the simulator's one bus is 0)
} busio_i2c_obj_t;
