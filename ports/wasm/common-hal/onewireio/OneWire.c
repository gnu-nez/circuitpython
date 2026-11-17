// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// onewireio for the simulator: in place of shared-module/onewireio/OneWire.c, which every
// CircuitPython port uses and which bit-bangs the pin with microsecond delays.  The object is the
// same (shared-module/onewireio/OneWire.h: a digitalio pin, claimed and released as there); the
// slots are done by the host (port/hw_imports.h), with the device models on that pin (js/bus.mjs):
// a model decoding the bus from its edges' timing would be at the mercy of the host's scheduling.
// What a program sees is the same: reset() is False when a device is present (the line pulled low),
// read_bit() the line's level, write_bit() a slot.

#include "shared-bindings/onewireio/OneWire.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
#include "port/hw_imports.h"

void common_hal_onewireio_onewire_construct(onewireio_onewire_obj_t *self, const mcu_pin_obj_t *pin) {
    self->pin.base.type = &digitalio_digitalinout_type;     // (the object's own type: its binding sets it)
    common_hal_digitalio_digitalinout_construct(&self->pin, pin);
}

bool common_hal_onewireio_onewire_deinited(onewireio_onewire_obj_t *self) {
    return common_hal_digitalio_digitalinout_deinited(&self->pin);
}

void common_hal_onewireio_onewire_deinit(onewireio_onewire_obj_t *self) {
    if (common_hal_onewireio_onewire_deinited(self)) {
        return;
    }
    common_hal_digitalio_digitalinout_deinit(&self->pin);
}

bool common_hal_onewireio_onewire_reset(onewireio_onewire_obj_t *self) {
    return !hw_onewire_reset(self->pin.pin->number);
}

bool common_hal_onewireio_onewire_read_bit(onewireio_onewire_obj_t *self) {
    return hw_onewire_read_bit(self->pin.pin->number) != 0;
}

void common_hal_onewireio_onewire_write_bit(onewireio_onewire_obj_t *self, bool bit) {
    hw_onewire_write_bit(self->pin.pin->number, bit ? 1 : 0);
}
