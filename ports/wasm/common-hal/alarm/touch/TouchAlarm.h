// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// alarm.touch isn't available (CIRCUITPY_ALARM_TOUCH = 0); this header only
// satisfies shared-bindings/alarm/touch/TouchAlarm.h.
#pragma once

#include "py/obj.h"
#include "common-hal/microcontroller/Pin.h"

typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *pin;
} alarm_touch_touchalarm_obj_t;
