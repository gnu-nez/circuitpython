// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/microcontroller/Pin.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// Pin.c — the chip's pins (chips/<chip>/pins.h; GPIO_MAX_PINS slots).
//
// A pin's level, direction and role live in port_mem.hal_gpio (MEMFS-in-linear-memory); whether
// it's claimed or never reset, in the arrays below.

#include "common-hal/microcontroller/Pin.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hal.h"
#include "port/constants.h"
#include "py/gc.h"
#include "py/runtime.h"

#include <string.h>

// ---- Pin definitions ----
// The board's pin table (boards/<board>/pins.c, or the generic board's
// common-hal/board/board_pins.c) gives them their names (D0, A0, SDA, ...).

#define CHIP_PIN(name, n) \
    const mcu_pin_obj_t pin_##name = { \
        .base = { .type = &mcu_pin_type }, \
        .number = (n), \
    };
#if CIRCUITPY_CYW43
// The Wi-Fi chip's pins (CYW0-CYW2: the LED, SMPS mode, VBUS sense) are cyw43.CywPin, as on a Pico W or Pico 2 W.
#include "bindings/cyw43/__init__.h"
#define CHIP_CYW_PIN(name, n) \
    const mcu_pin_obj_t pin_##name = { \
        .base = { .type = &cyw43_pin_type }, \
        .number = (n), \
    };
#endif
#include WASM_CHIP_PINS
#undef CHIP_PIN
#undef CHIP_CYW_PIN

// Lookup table for pin_number -> pin object
static const mcu_pin_obj_t *const pin_table[GPIO_MAX_PINS] = {
    #define CHIP_PIN(name, n) [n] = &pin_##name,
    #include WASM_CHIP_PINS
    #undef CHIP_PIN
};

const mcu_pin_obj_t *mcu_pin_by_number(uint8_t number) {
    return number < GPIO_MAX_PINS ? pin_table[number] : NULL;
}

// Whether each pin is claimed, by pin number, as CircuitPython's other ports keep it
// (ports/raspberrypi's gpio_bank0_pin_claimed, ports/espressif's _in_use_pin_mask).  It was a
// field of the pin objects, which are const: written through a cast, which a compiler may
// assume never happens (review finding R47).
static bool pin_claimed[GPIO_MAX_PINS];

// The object that claimed each pin, where one is known (a DigitalInOut, a PWMOut, a bus).  On a
// board the pins go with the VM: its objects' finalisers release them (stop_mp), and an object
// that outlives the VM (a board's display, its bus and backlight, or the display a program kept
// as supervisor.runtime.display, moved off the heap by displayio_on_vm_stop) keeps them.  Here
// the VM outlives the program until the next run starts, so the resets after code.py release
// the claimed pins instead, all but those of an object off the VM's heap.  (It was never_reset
// in CircuitPython 10.)
static const void *pin_owner[GPIO_MAX_PINS];

static bool pin_number_is_kept(uint8_t pin_number) {
    const void *owner = pin_owner[pin_number];
    return pin_claimed[pin_number] && owner != NULL && !gc_ptr_on_heap(owner);
}

// ---- Pin management ----

// (A chip's pin list can have gaps, such as the SAMD21's PA26: no pin there.)
// Pins held through a deep sleep (preserve_dios), as the ESP32's gpio_hold_en
// holds them: their state is latched, so writes to them change nothing; the
// resets after code.py leave them alone (but they're free to claim); a reset
// of the pin itself (reset_pin_number: a DigitalInOut on it deinitialised)
// lets go, and so does a reset of the chip (pin_release_holds).
static uint64_t _held_mask;

// Pins the chip never lets go of (chips/<chip>/chip.h's CHIP_PIN_MASK_RESET_FORBIDDEN: an ESP32-S2's USB, PSRAM and
// flash pins), as CircuitPython's Espressif port's pin_mask_reset_forbidden: in use from the start and through every
// reset (reset_all_pins claims them), never released by a reset of the pin, untouched by deep sleep.  0 elsewhere.
#ifndef CHIP_PIN_MASK_RESET_FORBIDDEN
#define CHIP_PIN_MASK_RESET_FORBIDDEN 0
#endif
static bool pin_number_is_reset_forbidden(uint8_t pin_number) {
    return pin_number < 64 && ((((uint64_t)(CHIP_PIN_MASK_RESET_FORBIDDEN)) >> pin_number) & 1);
}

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
        if (pin_table[i] == NULL) {
            continue;
        }
        if (pin_number_is_reset_forbidden(i)) {
            pin_claimed[i] = true;      // (as the Espressif port's _in_use_pin_mask = ... | pin_mask_reset_forbidden)
        } else if (!pin_number_is_kept(i)) {
            pin_claimed[i] = false;
            pin_owner[i] = NULL;
        }
    }
}

// Release the JS-visible roles of every pin that's no longer claimed, keeping
// those of kept pins (a display's bus, its backlight), which stay in use
// across runs as on a board.
void release_unclaimed_pin_roles(void) {
    for (int i = 0; i < GPIO_MAX_PINS; i++) {
        if ((pin_table[i] == NULL || !pin_claimed[i]) && hal_pin_is_claimed(i) && !pin_number_is_held(i)
            && !board_reset_pin_number(i)) {
            hal_release_pin(i);
        }
    }
}

// A board's own reset state for a pin (the RP2 port's board_reset_pin_number): true when the board has set the pin
// itself (a board.c that keeps a pin driven), which then isn't released.
MP_WEAK bool board_reset_pin_number(uint8_t pin_number) {
    (void)pin_number;
    return false;
}

// Reset one pin to its quiescent state (the chip's reset state: hal_release_pin),
// letting go of a hold on it first, as CircuitPython's reset_pin_number does.
void reset_pin_number(uint8_t pin_number) {
    if (pin_number_is_reset_forbidden(pin_number)) {
        return;                         // (the Espressif port's _reset_pin: never these)
    }
    if (pin_number < GPIO_MAX_PINS && pin_table[pin_number] != NULL) {
        pin_claimed[pin_number] = false;
        pin_owner[pin_number] = NULL;
        _held_mask &= ~((uint64_t)1 << pin_number);
        if (board_reset_pin_number(pin_number)) {
            return;
        }
        hal_release_pin(pin_number);   // preserves the category
    }
}

// The chip goes to deep sleep: every pin that may be reset is released
// (input, not driven, its role gone), so its output goes off, as the chip's
// do; kept pins (a display's) and held ones (preserve_dios) keep theirs.
void release_all_pins_for_sleep(void) {
    for (int i = 0; i < GPIO_MAX_PINS; i++) {
        if (pin_table[i] != NULL && !pin_number_is_kept(i) && !pin_number_is_held(i) && !pin_number_is_reset_forbidden(i)) {
            pin_claimed[i] = false;
            pin_owner[i] = NULL;
            hal_release_pin(i);
        }
    }
}

void claim_pin(const mcu_pin_obj_t *pin) {
    claim_pin_for(pin, NULL);
}

// Claim a pin for an object, which keeps it through the resets after code.py while the object is
// off the VM's heap (pin_owner).
void claim_pin_for(const mcu_pin_obj_t *pin, const void *owner) {
    if (pin->number < GPIO_MAX_PINS) {     // (every pin object's is: they come from the table's list)
        pin_claimed[pin->number] = true;
        pin_owner[pin->number] = owner;
    }
}

// An object holding a claimed pin moved (CircuitPython 11's move functions: a display keeping
// its bus or backlight as the VM ends, or giving it back to a new VM).
void pin_number_set_owner(uint8_t pin_number, const void *owner) {
    if (pin_number < GPIO_MAX_PINS && pin_claimed[pin_number]) {
        pin_owner[pin_number] = owner;
    }
}

void common_hal_mcu_pin_claim(const mcu_pin_obj_t *pin) {
    claim_pin(pin);
}

bool pin_number_is_free(uint8_t pin_number) {
    if (pin_number >= GPIO_MAX_PINS) {
        return false;
    }
    return pin_table[pin_number] != NULL && !pin_claimed[pin_number];
}

void common_hal_reset_pin(const mcu_pin_obj_t *pin) {
    if (pin == NULL) {
        return;
    }
    reset_pin_number(pin->number);
}

bool common_hal_mcu_pin_is_free(const mcu_pin_obj_t *pin) {
    return pin_number_is_free(pin->number);
}

// validate_obj_is_free_pin is provided by shared-bindings/microcontroller/Pin.c

// Claim a pin by number (a bus that owns a run of pins, like ParallelBus's data pins).
void claim_pin_number(uint8_t pin_number) {
    claim_pin_number_for(pin_number, NULL);
}

void claim_pin_number_for(uint8_t pin_number, const void *owner) {
    if (pin_number < GPIO_MAX_PINS && pin_table[pin_number] != NULL) {
        claim_pin_for(pin_table[pin_number], owner);
    }
}

// The pin's number (shared-bindings/microcontroller/Pin.c's validate_pins uses it: imagecapture's data pins), as
// every port has it.
uint8_t common_hal_mcu_pin_number(const mcu_pin_obj_t *pin) {
    return pin->number;
}

// A pin reset by its number (shared-module/rgbmatrix resets its pins so on deinit), as every port has it.
void common_hal_mcu_pin_reset_number(uint8_t pin_no) {
    reset_pin_number(pin_no);
}
