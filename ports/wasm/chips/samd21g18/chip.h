// SPDX-License-Identifier: MIT
#pragma once
// PB23 is pin 55, so 64 slots.
#define GPIO_MAX_PINS 64
// No hardware random number generator on this chip: os.urandom() raises (common-hal/os).
#define WASM_CHIP_NO_TRNG 1
