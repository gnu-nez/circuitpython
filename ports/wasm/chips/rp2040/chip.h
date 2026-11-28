// SPDX-License-Identifier: MIT
#pragma once
#if CIRCUITPY_CYW43
#define GPIO_MAX_PINS 33     // (GPIO0-29, and a Pico W's CYW43439 pins, CYW0-CYW2, as 30-32: pins.h)
#else
#define GPIO_MAX_PINS 32
#endif

// microcontroller.cpu.uid's length (and the USB serial number's): the flash chip's unique ID (ports/raspberrypi: PICO_UNIQUE_BOARD_ID_SIZE_BYTES, 8).
#define CHIP_UID_LENGTH 8
