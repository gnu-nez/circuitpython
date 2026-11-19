// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for the Pico SDK's hardware/gpio.h, for CircuitPython's own cyw43 binding: its deep sleep
// turns the Wi-Fi chip off through WL_REG_ON (GPIO23, inside the Pico W), which the simulator has no chip to turn off.
#pragma once
#include <stdbool.h>
#define GPIO_OUT 1
static inline void gpio_set_dir(unsigned gpio, bool out) { (void)gpio; (void)out; }
static inline void gpio_put(unsigned gpio, bool value) { (void)gpio; (void)value; }
