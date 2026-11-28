// SPDX-License-Identifier: MIT
#pragma once
// PB31 is pin 63, so 64 slots.
#define GPIO_MAX_PINS 64

// microcontroller.cpu.uid's length (and the USB serial number's): the SAMD51 serial number: 128 bits (ports/atmel-samd: 16).
#define CHIP_UID_LENGTH 16
