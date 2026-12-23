// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/chassis/hal.c by CircuitPython contributors
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/hal.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/hal.c — HAL implementation: claim/release, dirty scan, latch,
// metadata, WASM exports.
//
// Merges the chassis direct-memory access pattern with the supervisor's
// category/role/flag system.  All access is via pointers into port_mem —
// no FD-based I/O (the old supervisor pattern used lseek/read/write on
// MEMFS fds; that's replaced by direct memory here).
//
// Design refs:
//   design/wasm-layer.md                    (wasm layer, peripheral simulation)
//   design/behavior/01-hardware-init.md     (GPIO layout, 32 pins)

#include "py/mpconfig.h"   // the board's WASM_RESET_* pins
#include "port/hal.h"
#include "port/port_memory.h"
#include "port/constants.h"
#include "port/ffi_imports.h"
#include "port/hw_imports.h"
#include <string.h>

// ── Init / Reset ──

void hal_init(void) {
    memset(port_mem.hal_gpio, 0, sizeof(port_mem.hal_gpio));
    memset(port_mem.hal_analog, 0, sizeof(port_mem.hal_analog));
    port_mem.hal_gpio_dirty = 0;
    port_mem.hal_analog_dirty = 0;
    port_mem.hal_change_count = 0;

    hal_init_pin_categories();
}

// ── Release ──

// What a reset pin becomes, as on the board's chip.  By default an input with
// no pull, reading low.  The ESP32-S2 (CircuitPython's _reset_pin, and the
// MagTag's board.c) leaves an input with its pull-up on, so it reads high,
// except the pins in WASM_RESET_PULL_DOWN_PINS (the status LED, the double-tap
// pin) and WASM_RESET_NO_PULL_PINS (the MagTag's speaker enable, pulled down
// on the board).
#ifndef WASM_RESET_PULL_UP_PINS
#define WASM_RESET_PULL_UP_PINS   (0)
#endif
#ifndef WASM_RESET_PULL_DOWN_PINS
#define WASM_RESET_PULL_DOWN_PINS (0)
#endif
#ifndef WASM_RESET_NO_PULL_PINS
#define WASM_RESET_NO_PULL_PINS   (0)
#endif
#define RESET_PULL_NONE 0                    // digitalio_pull_t: PULL_NONE, PULL_UP, PULL_DOWN
#define RESET_PULL_UP   1
#define RESET_PULL_DOWN 2

void hal_release_pin(uint8_t pin) {
    if (pin >= GPIO_MAX_PINS) return;

    uint8_t *slot = gpio_slot(pin);
    uint8_t category = slot[GPIO_CATEGORY];  // preserve category across reset
    if (slot[GPIO_ROLE] == ROLE_PWM) {
        // A PWM output stops with its pin (the end of a run resets it): the device on the pin
        // is told, as when the program deinits the PWMOut itself.
        hw_pwm_set(pin, 0, 0);
    }
    if (slot[GPIO_ROLE] == ROLE_DAC) {
        // The same for a DAC output (analogio.AnalogOut): off, its slot cleared.
        memset(analog_slot(pin), 0, PORT_ANALOG_SLOT_SIZE);
        hw_analog_out(pin, 0);
    }
    bool was_output = slot[GPIO_DIRECTION] != HAL_DIR_INPUT;
    uint64_t bit = (uint64_t)1 << pin;
    uint8_t pull = (WASM_RESET_PULL_DOWN_PINS & bit) ? RESET_PULL_DOWN
        : (WASM_RESET_NO_PULL_PINS & bit) ? RESET_PULL_NONE
        : (WASM_RESET_PULL_UP_PINS & bit) ? RESET_PULL_UP : RESET_PULL_NONE;

    slot[GPIO_ROLE] = ROLE_UNCLAIMED;
    slot[GPIO_ENABLED] = HAL_ENABLED_NO;
    slot[GPIO_FLAGS] = GF_C_WROTE;
    slot[GPIO_VALUE] = pull == RESET_PULL_UP ? 1 : 0;   // the pull's level, until something drives the pin
    slot[GPIO_PULL] = pull;
    slot[GPIO_DIRECTION] = HAL_DIR_INPUT;
    slot[GPIO_LATCHED] = slot[GPIO_VALUE];
    slot[GPIO_CATEGORY] = category;  // category survives reset
    // An output that stops driving: the device models watching it (an LED, a chip select) are
    // told, with the level it reads now, as they would see on the board (an LED goes dark even
    // where the level is the one it drove: review finding R44).  An input's pull is back to the
    // reset one: a device driving the pin still wins (js/bus.mjs).
    if (was_output) {
        ffi_notify(NOTIFY_PIN_CHANGED, pin, slot[GPIO_VALUE], NOTIFY_RELEASED);
    } else {
        ffi_notify(NOTIFY_PIN_INPUT, pin, slot[GPIO_VALUE], 0);
    }
}

void hal_release_all(void) {
    for (int i = 0; i < GPIO_MAX_PINS; i++) {
        if (gpio_slot(i)[GPIO_ROLE] != ROLE_UNCLAIMED) {
            hal_release_pin(i);
        }
    }
}

// ── Query ──

bool hal_pin_is_claimed(uint8_t pin) {
    if (pin >= GPIO_MAX_PINS) return false;
    return gpio_slot(pin)[GPIO_ROLE] != ROLE_UNCLAIMED;
}

// ── Pin metadata — direct memory access ──

void hal_set_role(uint8_t pin, uint8_t role) {
    if (pin >= GPIO_MAX_PINS) return;
    gpio_slot(pin)[GPIO_ROLE] = role;
}

void hal_set_flag(uint8_t pin, uint8_t flag) {
    if (pin >= GPIO_MAX_PINS) return;
    gpio_slot(pin)[GPIO_FLAGS] |= flag;
}

void hal_clear_flag(uint8_t pin, uint8_t flag) {
    if (pin >= GPIO_MAX_PINS) return;
    gpio_slot(pin)[GPIO_FLAGS] &= ~flag;
}

uint8_t hal_get_flags(uint8_t pin) {
    if (pin >= GPIO_MAX_PINS) return 0;
    return gpio_slot(pin)[GPIO_FLAGS];
}

void hal_set_category(uint8_t pin, uint8_t category) {
    if (pin >= GPIO_MAX_PINS) return;
    gpio_slot(pin)[GPIO_CATEGORY] = category;
}

uint8_t hal_get_category(uint8_t pin) {
    if (pin >= GPIO_MAX_PINS) return HAL_CAT_NONE;
    return gpio_slot(pin)[GPIO_CATEGORY];
}

// Weak default — overridden by board pins.c
__attribute__((weak))
void hal_init_pin_categories(void) {
    // No board table → categories stay zeroed.
}

// ── Dirty flag implementation ──

void hal_mark_gpio_dirty(uint8_t pin) {
    if (pin < GPIO_MAX_PINS) {
        port_mem.hal_gpio_dirty |= (1ULL << pin);
        port_mem.hal_change_count++;
    }
}

void hal_mark_analog_dirty(uint8_t pin) {
    if (pin < GPIO_MAX_PINS) {
        port_mem.hal_analog_dirty |= (1ULL << pin);
        port_mem.hal_change_count++;
    }
}

// ── HAL step — scan dirty, latch inputs, clear ──

void hal_step(void) {
    uint64_t dirty = port_mem.hal_gpio_dirty;
    if (dirty) {
        port_mem.hal_change_count++;
        port_mem.hal_gpio_dirty = 0;
        port_mem.state.flags |= PF_HAL_DIRTY;

        while (dirty) {
            int pin = __builtin_ctzll(dirty);
            dirty &= dirty - 1;

            uint8_t *slot = gpio_slot(pin);

            // Clear JS_WROTE, set C_READ
            slot[GPIO_FLAGS] = (slot[GPIO_FLAGS] & ~GF_JS_WROTE) | GF_C_READ;

            // Latch input value
            slot[GPIO_LATCHED] = slot[GPIO_VALUE];
        }
    }

    uint64_t analog_dirty = port_mem.hal_analog_dirty;
    if (analog_dirty) {
        port_mem.hal_change_count++;
        port_mem.hal_analog_dirty = 0;
    }
}

// ── WASM exports — JS calls these to set dirty flags ──

__attribute__((export_name("hal_mark_gpio_dirty")))
void _export_hal_mark_gpio_dirty(int pin) {
    hal_mark_gpio_dirty((uint8_t)pin);
}

__attribute__((export_name("hal_mark_analog_dirty")))
void _export_hal_mark_analog_dirty(int pin) {
    hal_mark_analog_dirty((uint8_t)pin);
}

__attribute__((export_name("hal_get_change_count")))
uint32_t _export_hal_get_change_count(void) {
    return port_mem.hal_change_count;
}
