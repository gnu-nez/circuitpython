// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#include "py/runtime.h"
#include "common-hal/countio/Counter.h"
#include "shared-bindings/countio/Counter.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
#include "port/hw_imports.h"

void common_hal_countio_counter_construct(countio_counter_obj_t *self, const mcu_pin_obj_t *pin, countio_edge_t edge, digitalio_pull_t pull) {
    common_hal_digitalio_digitalinout_construct(&self->io, pin);     // (claims the pin: in use raises)
    common_hal_digitalio_digitalinout_switch_to_input(&self->io, pull);
    self->kind = edge == EDGE_RISE ? 1 : edge == EDGE_FALL ? 2 : 3;
    self->start = hw_edge_count(pin->number, self->kind);
    self->base_count = 0;
}

bool common_hal_countio_counter_deinited(countio_counter_obj_t *self) {
    return common_hal_digitalio_digitalinout_deinited(&self->io);
}

void common_hal_countio_counter_deinit(countio_counter_obj_t *self) {
    if (common_hal_countio_counter_deinited(self)) {
        return;
    }
    common_hal_digitalio_digitalinout_deinit(&self->io);
}

mp_int_t common_hal_countio_counter_get_count(countio_counter_obj_t *self) {
    return self->base_count + (mp_int_t)(uint32_t)(hw_edge_count(self->io.pin->number, self->kind) - self->start);
}

void common_hal_countio_counter_set_count(countio_counter_obj_t *self, mp_int_t new_count) {
    self->start = hw_edge_count(self->io.pin->number, self->kind);
    self->base_count = new_count;
}
