// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT

#include "py/runtime.h"
#include "shared-bindings/alarm/pin/PinAlarm.h"
#include "common-hal/alarm/__init__.h"

void common_hal_alarm_pin_pinalarm_construct(alarm_pin_pinalarm_obj_t *self,
    const mcu_pin_obj_t *pin, bool value, bool edge, bool pull) {
    #if WASM_ALARM_LEVEL_ONLY
    if (edge) {
        mp_raise_ValueError(MP_ERROR_TEXT("Cannot wake on pin edge. Only level."));
    }
    #endif
    self->pin = pin;
    self->value = value;
    self->edge = edge;
    self->pull = pull;
}

const mcu_pin_obj_t *common_hal_alarm_pin_pinalarm_get_pin(alarm_pin_pinalarm_obj_t *self) {
    return self->pin;
}

bool common_hal_alarm_pin_pinalarm_get_value(alarm_pin_pinalarm_obj_t *self) {
    return self->value;
}

bool common_hal_alarm_pin_pinalarm_get_edge(alarm_pin_pinalarm_obj_t *self) {
    return self->edge;
}

bool common_hal_alarm_pin_pinalarm_get_pull(alarm_pin_pinalarm_obj_t *self) {
    return self->pull;
}
