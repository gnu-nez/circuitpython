// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/digitalio/DigitalInOut.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// DigitalInOut.c — Virtual GPIO via direct memory access.
//
// All pin state lives in port_mem.hal_gpio (MEMFS-in-linear-memory).
// Each pin occupies a 12-byte slot accessed via gpio_slot(pin).
// C writes are immediate — no FD calls, no lseek/read/write.
//
// Slot layout (12 bytes per pin — see port/constants.h):
//   [0] enabled    (int8: -1=never_reset, 0=disabled, 1=enabled)
//   [1] direction  (uint8: 0=input, 1=output, 2=output_open_drain)
//   [2] value      (uint8: 0/1)
//   [3] pull       (uint8: 0=none, 1=up, 2=down)
//   [4] role       (uint8: ROLE_*)
//   [5] flags      (uint8: GF_*)
//   [6] category   (uint8: HAL_CAT_*)
//   [7] latched    (uint8: captured input value)
//   [8-11] reserved

#include "port/ffi_imports.h"
#include "port/hw_imports.h"
#include "common-hal/digitalio/DigitalInOut.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "common-hal/microcontroller/Pin.h"   // pin_number_is_held
#include "port/hal.h"
#include "port/port_memory.h"
#include "port/constants.h"
#include "py/runtime.h"

#include <string.h>

// A pin held through a deep sleep (preserve_dios, Pin.c) keeps its latched
// state: as with the ESP32's gpio_hold_en, configuring or writing it changes
// nothing until the hold goes (this DigitalInOut deinitialised, or a reset).
static inline bool held(const digitalio_digitalinout_obj_t *self) {
    return pin_number_is_held(self->pin->number);
}

digitalinout_result_t common_hal_digitalio_digitalinout_construct(
    digitalio_digitalinout_obj_t *self, const mcu_pin_obj_t *pin) {
    self->pin = pin;
    claim_pin_for(pin, self);

    if (!pin_number_is_held(pin->number)) {
        uint8_t *slot = gpio_slot(pin->number);
        uint8_t category = slot[GPIO_CATEGORY];
        memset(slot, 0, GPIO_SLOT_SIZE);        // an input, no pull
        slot[GPIO_CATEGORY] = category;
        slot[GPIO_ENABLED] = HAL_ENABLED_YES;
        slot[GPIO_ROLE] = ROLE_DIGITAL_IN;
        ffi_notify(NOTIFY_PIN_INPUT, pin->number, 0, 0);   // a device driving it wins
    }

    return DIGITALINOUT_OK;
}

void common_hal_digitalio_digitalinout_deinit(digitalio_digitalinout_obj_t *self) {
    if (common_hal_digitalio_digitalinout_deinited(self)) {
        return;
    }
    // The pin's reset state (and a hold on it goes), keeping its category.
    reset_pin_number(self->pin->number);
    self->pin = NULL;
}

bool common_hal_digitalio_digitalinout_deinited(digitalio_digitalinout_obj_t *self) {
    return self->pin == NULL;
}

bool common_hal_digitalio_digitalinout_is_moveable(digitalio_digitalinout_obj_t *self) {
    return !common_hal_digitalio_digitalinout_deinited(self);
}

// The pin's state stays as it is; only the object holding it changes.
bool common_hal_digitalio_digitalinout_move(digitalio_digitalinout_obj_t *self, digitalio_digitalinout_obj_t *destination) {
    if (!common_hal_digitalio_digitalinout_is_moveable(self)) {
        return false;
    }
    *destination = *self;
    pin_number_set_owner(self->pin->number, destination);
    self->pin = NULL;
    return true;
}

digitalio_direction_t common_hal_digitalio_digitalinout_get_direction(
    digitalio_digitalinout_obj_t *self) {
    uint8_t *slot = gpio_slot(self->pin->number);
    return slot[GPIO_DIRECTION] == HAL_DIR_INPUT
        ? DIRECTION_INPUT : DIRECTION_OUTPUT;
}

// What an input reads, as on a board: what a device on the pin drives, else its pull's level,
// else (no pull, nothing driving it) the level it last had, as a pin's own charge holds it for a
// while after it was driven (software touchio counts that charge running out through a pad's
// pull-down resistor, and finds no resistor when it doesn't).  C writes the pull's level and tells
// the bus, which writes a driving device's level over it (js/bus.mjs).  An output that becomes an
// input stops driving the pin, and the devices on it are told: an LED goes dark.  (It used to tell
// them nothing, so an LED stayed lit, and the input read the level the pin had last driven even
// with a device holding it the other way; a pull beat a device too: review finding R44.)
static void input_reads(digitalio_digitalinout_obj_t *self, digitalio_pull_t pull, bool was_output) {
    uint8_t *slot = gpio_slot(self->pin->number);
    slot[GPIO_PULL] = (uint8_t)pull;
    if (pull == PULL_UP) {
        slot[GPIO_VALUE] = 1;
    } else if (pull == PULL_DOWN) {
        slot[GPIO_VALUE] = 0;
    }
    if (was_output) {
        ffi_notify(NOTIFY_PIN_CHANGED, self->pin->number, slot[GPIO_VALUE], NOTIFY_RELEASED);
    } else {
        ffi_notify(NOTIFY_PIN_INPUT, self->pin->number, slot[GPIO_VALUE], 0);
    }
}

digitalinout_result_t common_hal_digitalio_digitalinout_switch_to_input(
    digitalio_digitalinout_obj_t *self, digitalio_pull_t pull) {
    if (held(self)) {
        return DIGITALINOUT_OK;
    }
    uint8_t *slot = gpio_slot(self->pin->number);
    bool was_output = slot[GPIO_DIRECTION] != HAL_DIR_INPUT;
    slot[GPIO_DIRECTION] = HAL_DIR_INPUT;
    slot[GPIO_ROLE] = ROLE_DIGITAL_IN;
    input_reads(self, pull, was_output);
    return DIGITALINOUT_OK;
}

digitalinout_result_t common_hal_digitalio_digitalinout_switch_to_output(
    digitalio_digitalinout_obj_t *self, bool value,
    digitalio_drive_mode_t drive_mode) {
    if (held(self)) {
        return DIGITALINOUT_OK;
    }
    uint8_t *slot = gpio_slot(self->pin->number);
    slot[GPIO_DIRECTION] = (drive_mode == DRIVE_MODE_OPEN_DRAIN)
        ? HAL_DIR_OUTPUT_OPEN_DRAIN : HAL_DIR_OUTPUT;
    slot[GPIO_VALUE] = value ? 1 : 0;
    slot[GPIO_ROLE] = ROLE_DIGITAL_OUT;
    ffi_notify(NOTIFY_PIN_CHANGED, self->pin->number, slot[GPIO_VALUE], NOTIFY_DRIVEN);
    return DIGITALINOUT_OK;
}

bool common_hal_digitalio_digitalinout_get_value(digitalio_digitalinout_obj_t *self) {
    uint8_t *slot = gpio_slot(self->pin->number);
    if (slot[GPIO_DIRECTION] == HAL_DIR_INPUT) {
        hw_pin_update(self->pin->number);   // let devices update what they drive
    }
    uint8_t flags = slot[GPIO_FLAGS];

    // If the port latched an input value (like a GPIO interrupt capture),
    // return the latched value instead of the live value.  This ensures
    // the VM sees a button press even if JS already released (mouseup)
    // before the VM woke from time.sleep().
    if (flags & GF_LATCHED) {
        uint8_t val = slot[GPIO_LATCHED];
        slot[GPIO_FLAGS] = (flags & ~(GF_LATCHED | GF_JS_WROTE)) | GF_C_READ;
        return val != 0;
    }

    // Normal read
    if (flags & GF_JS_WROTE) {
        slot[GPIO_FLAGS] = (flags & ~GF_JS_WROTE) | GF_C_READ;
    }
    return slot[GPIO_VALUE] != 0;
}

void common_hal_digitalio_digitalinout_set_value(digitalio_digitalinout_obj_t *self,
    bool value) {
    if (held(self)) {
        return;
    }
    uint8_t *slot = gpio_slot(self->pin->number);
    uint8_t v = value ? 1 : 0;
    bool changed = slot[GPIO_VALUE] != v;
    slot[GPIO_VALUE] = v;
    slot[GPIO_FLAGS] |= GF_C_WROTE;
    if (changed) {
        // Tell the JS device models now, so they see pin changes in the
        // same order as bus traffic (bit-banged protocols, chip selects).
        ffi_notify(NOTIFY_PIN_CHANGED, self->pin->number, v, NOTIFY_DRIVEN);
    }
}

digitalio_pull_t common_hal_digitalio_digitalinout_get_pull(
    digitalio_digitalinout_obj_t *self) {
    uint8_t *slot = gpio_slot(self->pin->number);
    return (digitalio_pull_t)slot[GPIO_PULL];
}

digitalinout_result_t common_hal_digitalio_digitalinout_set_pull(
    digitalio_digitalinout_obj_t *self, digitalio_pull_t pull) {
    if (held(self)) {
        return DIGITALINOUT_OK;
    }
    input_reads(self, pull, false);         // (only an input has a pull: shared-bindings checks)
    return DIGITALINOUT_OK;
}

digitalio_drive_mode_t common_hal_digitalio_digitalinout_get_drive_mode(
    digitalio_digitalinout_obj_t *self) {
    uint8_t *slot = gpio_slot(self->pin->number);
    return slot[GPIO_DIRECTION] == HAL_DIR_OUTPUT_OPEN_DRAIN
        ? DRIVE_MODE_OPEN_DRAIN : DRIVE_MODE_PUSH_PULL;
}

digitalinout_result_t common_hal_digitalio_digitalinout_set_drive_mode(
    digitalio_digitalinout_obj_t *self, digitalio_drive_mode_t drive_mode) {
    if (held(self)) {
        return DIGITALINOUT_OK;
    }
    uint8_t *slot = gpio_slot(self->pin->number);
    slot[GPIO_DIRECTION] = (drive_mode == DRIVE_MODE_OPEN_DRAIN)
        ? HAL_DIR_OUTPUT_OPEN_DRAIN : HAL_DIR_OUTPUT;
    return DIGITALINOUT_OK;
}

#if CIRCUITPY_CYW43
// A CywPin (the Wi-Fi chip's: board.LED on a Pico W) can be a DigitalInOut, as the RP2 port allows (its
// common_hal_digitalio_validate_pin); every other peripheral still asks for a microcontroller pin.
#include "bindings/cyw43/__init__.h"
const mcu_pin_obj_t *common_hal_digitalio_validate_pin(mp_obj_t obj) {
    return validate_obj_is_free_pin_including_cyw43(obj, MP_QSTR_pin);
}
#endif

// A pin's input register, for the code that reads pins directly (shared-module/floppyio's MP_WEAK flux_readinto, which
// the simulator's own replaces): the word of the port's GPIO memory holding the pin's live level (GPIO_VALUE, the byte
// devices drive; not digitalio's latch), and that byte's low bit.  Reading only, as the callers use.
bool common_hal_digitalio_has_reg_op(digitalinout_reg_op_t op) {
    return op == DIGITALINOUT_REG_READ;
}

volatile uint32_t *common_hal_digitalio_digitalinout_get_reg(digitalio_digitalinout_obj_t *self, digitalinout_reg_op_t op, uint32_t *mask) {
    if (op != DIGITALINOUT_REG_READ) {
        return NULL;
    }
    uintptr_t at = (uintptr_t)&gpio_slot(self->pin->number)[GPIO_VALUE];
    *mask = 1u << (8 * (at & 3));
    return (volatile uint32_t *)(at & ~(uintptr_t)3);
}
