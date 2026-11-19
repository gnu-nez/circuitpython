// SPDX-License-Identifier: MIT
#pragma once
#if CIRCUITPY_CYW43
#define GPIO_MAX_PINS 33     // (GPIO0-29, and a Pico W's CYW43439 pins, CYW0-CYW2, as 30-32: pins.h)
#else
#define GPIO_MAX_PINS 32
#endif
