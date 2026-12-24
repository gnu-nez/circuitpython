// SPDX-License-Identifier: MIT
#pragma once
#if CIRCUITPY_CYW43
#define GPIO_MAX_PINS 33     // (GPIO0-29, and a Pico W's CYW43439 pins, CYW0-CYW2, as 30-32: pins.h)
#else
#define GPIO_MAX_PINS 32
#endif

// microcontroller.cpu.uid's length (and the USB serial number's): the flash chip's unique ID (ports/raspberrypi: PICO_UNIQUE_BOARD_ID_SIZE_BYTES, 8).
#define CHIP_UID_LENGTH 8

// microcontroller.cpu.frequency at power-on: ports/raspberrypi: clock_get_hz(clk_sys), the SDK's SYS_CLK_HZ (125 MHz: PICO_USE_FASTEST_SUPPORTED_CLOCK is 0).
#define CHIP_CPU_FREQUENCY_HZ (125000000)

// Through a chip reset (port/chip_reset.c): RP2040: sleep_memory in .uninitialized RAM (with its check), kept through every reset; the always-on timer starts again at 0, 2000-01-01.
#define CHIP_SLEEP_MEMORY_KEPT(kind) (1)
// alarm.sleep_memory's length, bytes: ports/raspberrypi's SLEEP_MEMORY_LENGTH.
#define CHIP_SLEEP_MEMORY_LENGTH 256
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_RESTARTS

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): CircuitPython 11.0.1's ports/raspberrypi/mpconfigport.mk:116 (IN and OUT the pairs, py/circuitpy_mpconfig.mk).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 8
#define CHIP_USB_NUM_IN_ENDPOINTS 8
#define CHIP_USB_NUM_OUT_ENDPOINTS 8
