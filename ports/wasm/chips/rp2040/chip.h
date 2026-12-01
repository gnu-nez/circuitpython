// SPDX-License-Identifier: MIT
#pragma once
#if CIRCUITPY_CYW43
#define GPIO_MAX_PINS 33     // (GPIO0-29, and a Pico W's CYW43439 pins, CYW0-CYW2, as 30-32: pins.h)
#else
#define GPIO_MAX_PINS 32
#endif

// microcontroller.cpu.uid's length (and the USB serial number's): the flash chip's unique ID (ports/raspberrypi: PICO_UNIQUE_BOARD_ID_SIZE_BYTES, 8).
#define CHIP_UID_LENGTH 8

// Through a chip reset (port/chip_reset.c, D36): RP2040: sleep_memory in .uninitialized RAM (with its check), kept through every reset; the always-on timer starts again at 0, 2000-01-01.
#define CHIP_SLEEP_MEMORY_KEPT(kind) (1)
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_RESTARTS

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): CircuitPython 10.3.2's ports/raspberrypi/mpconfigport.mk:89 (IN and OUT the pairs, py/circuitpy_mpconfig.mk).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 8
#define CHIP_USB_NUM_IN_ENDPOINTS 8
#define CHIP_USB_NUM_OUT_ENDPOINTS 8
