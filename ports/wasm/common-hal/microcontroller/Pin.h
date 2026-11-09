// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/microcontroller/Pin.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// Pin.h — the chip's pins (chips/<chip>/pins.h) for the WASM port.
//
// Pin state lives in port_mem.hal_gpio (MEMFS-in-linear-memory).
#pragma once

#include "py/obj.h"
#include <stdint.h>
#include <stdbool.h>

// Capability flags
#define CAP_GPIO  (1 << 0)
#define CAP_ADC   (1 << 1)
#define CAP_DAC   (1 << 2)
#define CAP_PWM   (1 << 3)
#define CAP_I2C   (1 << 4)
#define CAP_SPI   (1 << 5)
#define CAP_UART  (1 << 6)
#define CAP_ALL   (CAP_GPIO | CAP_ADC | CAP_DAC | CAP_PWM | CAP_I2C | CAP_SPI | CAP_UART)

typedef struct {
    mp_obj_base_t base;
    uint8_t number;
    uint8_t capabilities;
    bool enabled;
    bool claimed;
    bool never_reset;
} mcu_pin_obj_t;

// The chip's pins (chips/<chip>/pins.h)
#define CHIP_PIN(name, n) extern const mcu_pin_obj_t pin_##name;
#include WASM_CHIP_PINS
#undef CHIP_PIN

// Pin management
void reset_all_pins(void);
void reset_pin_number(uint8_t pin_number);
void never_reset_pin_number(uint8_t pin_number);
bool pin_number_is_held(uint8_t pin_number);
void hold_pin_number(uint8_t pin_number);
void pin_release_holds(void);
void release_all_pins_for_sleep(void);
void claim_pin(const mcu_pin_obj_t *pin);
void claim_pin_number(uint8_t pin_number);
void release_unclaimed_pin_roles(void);
bool pin_number_is_free(uint8_t pin_number);
void common_hal_reset_pin(const mcu_pin_obj_t *pin);
void common_hal_never_reset_pin(const mcu_pin_obj_t *pin);
bool common_hal_mcu_pin_is_free(const mcu_pin_obj_t *pin);

// Validation
const mcu_pin_obj_t *validate_obj_is_free_pin(mp_obj_t obj, qstr arg_name);

// The pin object for a GPIO number (NULL if out of range).
const mcu_pin_obj_t *mcu_pin_by_number(uint8_t number);
