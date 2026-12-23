// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// alarm.touch.TouchAlarm for the WASM port: wakes the chip when a touch pad
// is touched (the device models' pads: js/bus.mjs touch_state).  Only the
// boards whose chip has touch alarms build it (the ESP32-S2's MagTag), and
// only on the pins its touch sensor has (WASM_ALARM_TOUCH_PINS).

#include "py/runtime.h"
#include "shared-bindings/alarm/touch/TouchAlarm.h"

#ifndef WASM_ALARM_TOUCH_PINS
#define WASM_ALARM_TOUCH_PINS (0)
#endif

void common_hal_alarm_touch_touchalarm_construct(alarm_touch_touchalarm_obj_t *self, const mcu_pin_obj_t *pin) {
    if (pin->number >= 64 || !((WASM_ALARM_TOUCH_PINS >> pin->number) & 1)) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("Invalid %q"), MP_QSTR_pin);
    }
    self->pin = pin;
}
