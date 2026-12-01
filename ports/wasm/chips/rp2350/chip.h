// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once
// RP2350A (the Pico 2's package): GPIO0-29, and the three pins of a Pico 2 W's CYW43439 as
// CYW0-CYW2 (pins.h): room for them after GPIO29.
#define GPIO_MAX_PINS 48

// microcontroller.cpu.uid's length (and the USB serial number's): the unique board ID (ports/raspberrypi: PICO_UNIQUE_BOARD_ID_SIZE_BYTES, 8).
#define CHIP_UID_LENGTH 8

// Through a chip reset (port/chip_reset.c, D36): RP2350: sleep_memory in .uninitialized RAM (with its check), kept through every reset; the always-on timer starts again at 0, 2000-01-01.
#define CHIP_SLEEP_MEMORY_KEPT(kind) (1)
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_RESTARTS

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): CircuitPython 10.3.2's ports/raspberrypi/mpconfigport.mk:89 (IN and OUT the pairs, py/circuitpy_mpconfig.mk).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 8
#define CHIP_USB_NUM_IN_ENDPOINTS 8
#define CHIP_USB_NUM_OUT_ENDPOINTS 8
