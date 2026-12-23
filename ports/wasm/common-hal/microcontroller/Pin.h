// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/microcontroller/Pin.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// Pin.h — the chip's pins (chips/<chip>/pins.h) for the WASM port.
//
// A pin's level, direction and role live in port_mem.hal_gpio (MEMFS-in-linear-memory); whether
// it's claimed or never reset, in Pin.c's arrays by pin number (the pin objects are const).
#pragma once

#include "py/obj.h"
#include <stdint.h>
#include <stdbool.h>

typedef struct {
    mp_obj_base_t base;
    uint8_t number;
} mcu_pin_obj_t;

// The chip's pins (chips/<chip>/pins.h)
#define CHIP_PIN(name, n) extern const mcu_pin_obj_t pin_##name;
#include WASM_CHIP_PINS
#undef CHIP_PIN

// Pin management
void reset_all_pins(void);
void reset_pin_number(uint8_t pin_number);
bool board_reset_pin_number(uint8_t pin_number);
bool pin_number_is_held(uint8_t pin_number);
void hold_pin_number(uint8_t pin_number);
void pin_release_holds(void);
void release_all_pins_for_sleep(void);
void claim_pin(const mcu_pin_obj_t *pin);
void claim_pin_number(uint8_t pin_number);
void claim_pin_for(const mcu_pin_obj_t *pin, const void *owner);
void claim_pin_number_for(uint8_t pin_number, const void *owner);
void pin_number_set_owner(uint8_t pin_number, const void *owner);
void release_unclaimed_pin_roles(void);
bool pin_number_is_free(uint8_t pin_number);
void common_hal_reset_pin(const mcu_pin_obj_t *pin);
bool common_hal_mcu_pin_is_free(const mcu_pin_obj_t *pin);
uint8_t common_hal_mcu_pin_number(const mcu_pin_obj_t *pin);   // (in each port's Pin.h since CircuitPython 11)

// Validation
const mcu_pin_obj_t *validate_obj_is_free_pin(mp_obj_t obj, qstr arg_name);

// The pin object for a GPIO number (NULL if out of range).
const mcu_pin_obj_t *mcu_pin_by_number(uint8_t number);

// "No pin", as the ESP port defines it (peripherals/pins.h: GPIO_NUM_NC, -1 in ESP-IDF): the ESP espcamera chip layer
// gives it for a camera pin not used.
#ifndef NO_PIN
#define NO_PIN (-1)
#endif
