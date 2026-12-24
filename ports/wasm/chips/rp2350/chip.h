// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once
// RP2350A (the Pico 2's package): GPIO0-29, and the three pins of a Pico 2 W's CYW43439 as
// CYW0-CYW2 (pins.h): room for them after GPIO29.
#define GPIO_MAX_PINS 48

// microcontroller.cpu.uid's length (and the USB serial number's): the unique board ID (ports/raspberrypi: PICO_UNIQUE_BOARD_ID_SIZE_BYTES, 8).
#define CHIP_UID_LENGTH 8

// microcontroller.cpu.frequency at power-on: ports/raspberrypi: clock_get_hz(clk_sys), the SDK's SYS_CLK_HZ (150 MHz).
#define CHIP_CPU_FREQUENCY_HZ (150000000)

// Through a chip reset (port/chip_reset.c): RP2350: sleep_memory in .uninitialized RAM (with its check), kept through every reset; the always-on timer starts again at 0, 2000-01-01.
#define CHIP_SLEEP_MEMORY_KEPT(kind) (1)
// alarm.sleep_memory's length, bytes: ports/raspberrypi's SLEEP_MEMORY_LENGTH.
#define CHIP_SLEEP_MEMORY_LENGTH 256
// Pin alarms that can wake the chip from deep sleep: powman's four GPIO wake-up slots (ports/raspberrypi's
// alarm_pin_pinalarm_set_alarms: "Too many PinAlarm" for a fifth).
#define CHIP_ALARM_DEEP_SLEEP_PIN_ALARMS_MAX 4
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_RESTARTS

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): CircuitPython 11.0.1's ports/raspberrypi/mpconfigport.mk:116 (IN and OUT the pairs, py/circuitpy_mpconfig.mk).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 8
#define CHIP_USB_NUM_IN_ENDPOINTS 8
#define CHIP_USB_NUM_OUT_ENDPOINTS 8
