// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/microcontroller/Pin.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// Pin.c — the chip's pins (chips/<chip>/pins.h; GPIO_MAX_PINS slots).
//
// Pin state lives in port_mem.hal_gpio (MEMFS-in-linear-memory).

#include "common-hal/microcontroller/Pin.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hal.h"
#include "port/constants.h"
#include "py/runtime.h"

#include <string.h>

// ---- Pin definitions ----
// All pins start with full capabilities. The board layout in
// board/board_pins.c assigns names (D0, A0, SDA, LED, etc.).

#define CHIP_PIN(name, n) \
    const mcu_pin_obj_t pin_##name = { \
        .base = { .type = &mcu_pin_type }, \
        .number = (n), \
        .capabilities = CAP_ALL, \
        .enabled = true, \
        .claimed = false, \
        .never_reset = false, \
    };
#include WASM_CHIP_PINS
#undef CHIP_PIN

// Lookup table for pin_number -> pin object
static const mcu_pin_obj_t *const pin_table[GPIO_MAX_PINS] = {
    #define CHIP_PIN(name, n) [n] = &pin_##name,
    #include WASM_CHIP_PINS
    #undef CHIP_PIN
};

const mcu_pin_obj_t *mcu_pin_by_number(uint8_t number) {
    return number < GPIO_MAX_PINS ? pin_table[number] : NULL;
}

// ---- Pin management ----

// (A chip's pin list can have gaps, such as the SAMD21's PA26: no pin there.)
// Pins held through a deep sleep (preserve_dios), as the ESP32's gpio_hold_en
// holds them: their state is latched, so writes to them change nothing; the
// resets after code.py leave them alone (but they're free to claim); a reset
// of the pin itself (reset_pin_number: a DigitalInOut on it deinitialised)
// lets go, and so does a reset of the chip (pin_release_holds).
static uint64_t _held_mask;

bool pin_number_is_held(uint8_t pin_number) {
    return pin_number < 64 && ((_held_mask >> pin_number) & 1);
}

void hold_pin_number(uint8_t pin_number) {
    if (pin_number < 64) {
        _held_mask |= (uint64_t)1 << pin_number;
    }
}

// The chip resets (it wakes from a real deep sleep): the holds go, and those
// pins are reset.
void pin_release_holds(void) {
    uint64_t held = _held_mask;
    _held_mask = 0;
    for (uint8_t i = 0; i < 64 && held; i++, held >>= 1) {
        if (held & 1) {
            reset_pin_number(i);
        }
    }
}

void reset_all_pins(void) {
    for (int i = 0; i < GPIO_MAX_PINS; i++) {
        mcu_pin_obj_t *p = (mcu_pin_obj_t *)pin_table[i];
        if (p != NULL && !p->never_reset) {
            p->claimed = false;
        }
    }
}

// Release the JS-visible roles of every pin that's no longer claimed, keeping
// those of never-reset pins (a display's bus, its backlight), which stay in
// use across runs as on a board.
void release_unclaimed_pin_roles(void) {
    for (int i = 0; i < GPIO_MAX_PINS; i++) {
        const mcu_pin_obj_t *p = pin_table[i];
        if ((p == NULL || !p->claimed) && hal_pin_is_claimed(i) && !pin_number_is_held(i)) {
            hal_release_pin(i);
        }
    }
}

// Reset one pin to its quiescent state (the chip's reset state: hal_release_pin),
// letting go of a hold on it first, as CircuitPython's reset_pin_number does.
void reset_pin_number(uint8_t pin_number) {
    if (pin_number < GPIO_MAX_PINS && pin_table[pin_number] != NULL) {
        mcu_pin_obj_t *p = (mcu_pin_obj_t *)pin_table[pin_number];
        p->claimed = false;
        p->never_reset = false;
        _held_mask &= ~((uint64_t)1 << pin_number);
        hal_release_pin(pin_number);   // preserves the category
    }
}

void never_reset_pin_number(uint8_t pin_number) {
    if (pin_number < GPIO_MAX_PINS && pin_table[pin_number] != NULL) {
        mcu_pin_obj_t *p = (mcu_pin_obj_t *)pin_table[pin_number];
        p->never_reset = true;
    }
}

// The chip goes to deep sleep: every pin that may be reset is released
// (input, not driven, its role gone), so its output goes off, as the chip's
// do; never-reset pins (a display's, preserve_dios) keep theirs.
void release_all_pins_for_sleep(void) {
    for (int i = 0; i < GPIO_MAX_PINS; i++) {
        mcu_pin_obj_t *p = (mcu_pin_obj_t *)pin_table[i];
        if (p != NULL && !p->never_reset && !pin_number_is_held(i)) {
            p->claimed = false;
            hal_release_pin(i);
        }
    }
}

void claim_pin(const mcu_pin_obj_t *pin) {
    mcu_pin_obj_t *p = (mcu_pin_obj_t *)pin;
    p->claimed = true;
}

void common_hal_mcu_pin_claim(const mcu_pin_obj_t *pin) {
    claim_pin(pin);
}

bool pin_number_is_free(uint8_t pin_number) {
    if (pin_number >= GPIO_MAX_PINS) {
        return false;
    }
    return pin_table[pin_number] != NULL && !pin_table[pin_number]->claimed;
}

void common_hal_reset_pin(const mcu_pin_obj_t *pin) {
    if (pin == NULL) {
        return;
    }
    reset_pin_number(pin->number);
}

void common_hal_never_reset_pin(const mcu_pin_obj_t *pin) {
    if (pin == NULL) {
        return;
    }
    never_reset_pin_number(pin->number);
}

bool common_hal_mcu_pin_is_free(const mcu_pin_obj_t *pin) {
    return pin_number_is_free(pin->number);
}

// validate_obj_is_free_pin is provided by shared-bindings/microcontroller/Pin.c

// Claim a pin by number (a bus that owns a run of pins, like ParallelBus's data pins).
void claim_pin_number(uint8_t pin_number) {
    if (pin_number < GPIO_MAX_PINS && pin_table[pin_number] != NULL) {
        claim_pin(pin_table[pin_number]);
    }
}
