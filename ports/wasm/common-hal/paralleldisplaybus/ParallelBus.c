// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// paralleldisplaybus.ParallelBus for the WASM port.  Like the atmel-samd
// version (ports/atmel-samd/common-hal/paralleldisplaybus/ParallelBus.c): 8
// data pins from data0 (byte aligned), and command, chip select, write, read
// and reset pins.  Bytes go to the controller's JS model through
// hw.parallel_send (js/devices/ili9341.mjs); the control pins are claimed and
// driven as on the board.

#include <string.h>

#include "shared-bindings/paralleldisplaybus/ParallelBus.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
#include "shared-bindings/microcontroller/__init__.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "common-hal/microcontroller/Pin.h"
#include "py/runtime.h"
#include "port/hw_imports.h"

void common_hal_paralleldisplaybus_parallelbus_construct(paralleldisplaybus_parallelbus_obj_t *self,
    const mcu_pin_obj_t *data0, const mcu_pin_obj_t *command, const mcu_pin_obj_t *chip_select,
    const mcu_pin_obj_t *write, const mcu_pin_obj_t *read, const mcu_pin_obj_t *reset, uint32_t frequency) {
    uint8_t data_pin = data0->number;
    if (data_pin % 8 != 0) {
        mp_raise_ValueError(MP_ERROR_TEXT("Data 0 pin must be byte aligned"));
    }
    for (uint8_t i = 0; i < 8; i++) {
        if (!pin_number_is_free(data_pin + i)) {
            mp_raise_ValueError_varg(MP_ERROR_TEXT("Bus pin %d is already in use"), i);
        }
    }
    self->deinited = false;
    self->data0_pin = data_pin;
    for (uint8_t i = 0; i < 8; i++) {
        claim_pin_number_for(data_pin + i, self);
    }
    hw_parallel_bus(data_pin, command->number, chip_select->number, write->number, read ? (int32_t)read->number : -1, frequency);
    self->command.base.type = &digitalio_digitalinout_type;
    common_hal_digitalio_digitalinout_construct(&self->command, command);
    common_hal_digitalio_digitalinout_switch_to_output(&self->command, true, DRIVE_MODE_PUSH_PULL);
    self->chip_select.base.type = &digitalio_digitalinout_type;
    common_hal_digitalio_digitalinout_construct(&self->chip_select, chip_select);
    common_hal_digitalio_digitalinout_switch_to_output(&self->chip_select, true, DRIVE_MODE_PUSH_PULL);
    self->write.base.type = &digitalio_digitalinout_type;
    common_hal_digitalio_digitalinout_construct(&self->write, write);
    common_hal_digitalio_digitalinout_switch_to_output(&self->write, true, DRIVE_MODE_PUSH_PULL);
    self->has_read = read != NULL;
    if (read != NULL) {
        self->read.base.type = &digitalio_digitalinout_type;
        common_hal_digitalio_digitalinout_construct(&self->read, read);
        common_hal_digitalio_digitalinout_switch_to_output(&self->read, true, DRIVE_MODE_PUSH_PULL);
    }
    self->has_reset = reset != NULL;
    if (reset != NULL) {
        self->reset.base.type = &digitalio_digitalinout_type;
        common_hal_digitalio_digitalinout_construct(&self->reset, reset);
        common_hal_digitalio_digitalinout_switch_to_output(&self->reset, true, DRIVE_MODE_PUSH_PULL);
        common_hal_paralleldisplaybus_parallelbus_reset(self);
    }
    // (CircuitPython 11 has no never-reset pins: a board's display bus lives on as the display it drives does,
    // shared-module/displayio/lifetime.c.)
    displayio_register(MP_OBJ_FROM_PTR(self));
}

// (data_pins=, out of order: shared-module/paralleldisplaybus/ParallelBus.c's message, as atmel-samd has none of its own.)

void common_hal_paralleldisplaybus_parallelbus_deinit(paralleldisplaybus_parallelbus_obj_t *self) {
    if (common_hal_paralleldisplaybus_parallelbus_is_deinited(self)) {
        return;
    }
    // (As atmel-samd's: a bus slot that was never constructed has no command pin.)
    if (self->command.base.type == NULL || self->command.base.type == &mp_type_NoneType) {
        return;
    }
    for (uint8_t i = 0; i < 8; i++) {
        reset_pin_number(self->data0_pin + i);
    }
    common_hal_digitalio_digitalinout_deinit(&self->command);
    common_hal_digitalio_digitalinout_deinit(&self->chip_select);
    common_hal_digitalio_digitalinout_deinit(&self->write);
    if (self->has_read) {
        common_hal_digitalio_digitalinout_deinit(&self->read);
    }
    if (self->has_reset) {
        common_hal_digitalio_digitalinout_deinit(&self->reset);
    }
    self->command.base.type = &mp_type_NoneType;
    self->deinited = true;
}

bool common_hal_paralleldisplaybus_parallelbus_reset(mp_obj_t obj) {
    paralleldisplaybus_parallelbus_obj_t *self = MP_OBJ_TO_PTR(obj);
    if (!self->has_reset) {
        return false;
    }
    common_hal_digitalio_digitalinout_set_value(&self->reset, false);
    common_hal_mcu_delay_us(4);
    common_hal_digitalio_digitalinout_set_value(&self->reset, true);
    return true;
}

bool common_hal_paralleldisplaybus_parallelbus_bus_free(mp_obj_t obj) {
    return true;
}

bool common_hal_paralleldisplaybus_parallelbus_begin_transaction(mp_obj_t obj) {
    paralleldisplaybus_parallelbus_obj_t *self = MP_OBJ_TO_PTR(obj);
    common_hal_digitalio_digitalinout_set_value(&self->chip_select, false);
    return true;
}

void common_hal_paralleldisplaybus_parallelbus_send(mp_obj_t obj, display_byte_type_t byte_type,
    display_chip_select_behavior_t chip_select, const uint8_t *data, uint32_t data_length) {
    paralleldisplaybus_parallelbus_obj_t *self = MP_OBJ_TO_PTR(obj);
    hw_parallel_send(self->data0_pin, byte_type == DISPLAY_COMMAND, data, data_length);
}

void common_hal_paralleldisplaybus_parallelbus_end_transaction(mp_obj_t obj) {
    paralleldisplaybus_parallelbus_obj_t *self = MP_OBJ_TO_PTR(obj);
    common_hal_digitalio_digitalinout_set_value(&self->chip_select, true);
}

