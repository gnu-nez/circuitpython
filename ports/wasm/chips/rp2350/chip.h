// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once
// RP2350A (the Pico 2's package): GPIO0-29, and the three pins of a Pico 2 W's CYW43439 as
// CYW0-CYW2 (pins.h): room for them after GPIO29.
#define GPIO_MAX_PINS 48

// microcontroller.cpu.uid's length (and the USB serial number's): the unique board ID (ports/raspberrypi: PICO_UNIQUE_BOARD_ID_SIZE_BYTES, 8).
#define CHIP_UID_LENGTH 8
