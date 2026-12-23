// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once

#include "py/obj.h"
#include "common-hal/microcontroller/Pin.h"
#include "supervisor/shared/async_flag.h"
#include "supervisor/shared/awaitable.h"

typedef struct {
    mp_obj_base_t base;
    circuitpy_async_lock_obj_t lock;
    const mcu_pin_obj_t *clock;         // NULL once deinited
    const mcu_pin_obj_t *mosi;
    const mcu_pin_obj_t *miso;
    uint32_t baudrate;
    uint8_t polarity;
    uint8_t phase;
    uint8_t bits;
} async_spi_spi_obj_t;
