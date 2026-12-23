// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/pwmio/PWMOut.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// PWMOut.c — PWM whose output the host's device models see.
//
// The pin's GPIO slot gets the role ROLE_PWM; the duty cycle and the
// frequency are kept in the PWMOut object and told to the host at each
// change (hw.pwm_set, port/hw_imports.h), for the devices that listen
// (a piezo, a servo, a backlight).

#include "port/hw_imports.h"
#include "common-hal/pwmio/PWMOut.h"
#include "shared-bindings/pwmio/PWMOut.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hal.h"
#include "port/port_memory.h"
#include "port/constants.h"
#include "py/runtime.h"

#include <string.h>

pwmout_result_t common_hal_pwmio_pwmout_construct(pwmio_pwmout_obj_t *self,
    const mcu_pin_obj_t *pin, uint16_t duty, uint32_t frequency,
    bool variable_frequency) {
    // 0 Hz is refused, as the other ports refuse it ("Invalid frequency", from the shared
    // bindings; review finding R45).  The setter's check is the shared bindings' own.
    if (frequency == 0) {
        return PWMOUT_INVALID_FREQUENCY;
    }
    self->pin = pin;
    self->variable_freq = variable_frequency;
    self->duty_cycle = duty;
    self->frequency = frequency;
    claim_pin_for(pin, self);
    hal_set_role(pin->number, ROLE_PWM);

    uint8_t *slot = gpio_slot(pin->number);
    slot[GPIO_ENABLED] = HAL_ENABLED_YES;
    slot[GPIO_FLAGS] |= GF_C_WROTE;
    hw_pwm_set(pin->number, duty, frequency);
    return PWMOUT_OK;
}

void common_hal_pwmio_pwmout_deinit(pwmio_pwmout_obj_t *self) {
    if (common_hal_pwmio_pwmout_deinited(self)) return;

    uint8_t *slot = gpio_slot(self->pin->number);
    memset(slot, 0, GPIO_SLOT_SIZE);
    hw_pwm_set(self->pin->number, 0, 0);
    reset_pin_number(self->pin->number);
    self->pin = NULL;
}

bool common_hal_pwmio_pwmout_deinited(pwmio_pwmout_obj_t *self) {
    return self->pin == NULL;
}

bool common_hal_pwmio_pwmout_is_moveable(pwmio_pwmout_obj_t *self) {
    return !common_hal_pwmio_pwmout_deinited(self);
}

// The pin's PWM keeps running; only the object holding it changes.
bool common_hal_pwmio_pwmout_move(pwmio_pwmout_obj_t *self, pwmio_pwmout_obj_t *destination) {
    if (!common_hal_pwmio_pwmout_is_moveable(self)) {
        return false;
    }
    *destination = *self;
    pin_number_set_owner(self->pin->number, destination);
    self->pin = NULL;
    return true;
}

void common_hal_pwmio_pwmout_set_duty_cycle(pwmio_pwmout_obj_t *self,
    uint16_t duty) {
    self->duty_cycle = duty;
    hal_set_flag(self->pin->number, GF_C_WROTE);
    hw_pwm_set(self->pin->number, duty, self->frequency);
}

uint16_t common_hal_pwmio_pwmout_get_duty_cycle(pwmio_pwmout_obj_t *self) {
    return self->duty_cycle;
}

void common_hal_pwmio_pwmout_set_frequency(pwmio_pwmout_obj_t *self,
    uint32_t frequency) {
    if (!self->variable_freq) {
        mp_raise_ValueError(
            MP_ERROR_TEXT("PWM frequency not writable when variable_frequency is False"));
    }
    self->frequency = frequency;
    hw_pwm_set(self->pin->number, self->duty_cycle, frequency);
}

uint32_t common_hal_pwmio_pwmout_get_frequency(pwmio_pwmout_obj_t *self) {
    return self->frequency;
}

bool common_hal_pwmio_pwmout_get_variable_frequency(pwmio_pwmout_obj_t *self) {
    return self->variable_freq;
}

const mcu_pin_obj_t *common_hal_pwmio_pwmout_get_pin(pwmio_pwmout_obj_t *self) {
    return self->pin;
}

