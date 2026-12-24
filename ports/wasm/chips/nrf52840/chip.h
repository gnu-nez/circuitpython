// SPDX-License-Identifier: MIT
#pragma once
#define GPIO_MAX_PINS 48

// microcontroller.cpu.uid's length (and the USB serial number's): FICR DEVICEID, 64 bits (ports/nordic: 8).
#define CHIP_UID_LENGTH 8

// microcontroller.cpu.frequency at power-on: ports/nordic: 64000000.
#define CHIP_CPU_FREQUENCY_HZ (64000000)

// Through a chip reset (port/chip_reset.c): nRF52840: sleep_memory and the RTC's offset in .uninitialized RAM, kept through every reset; the ticks start again, the time counting on from the offset.
#define CHIP_SLEEP_MEMORY_KEPT(kind) (1)
// alarm.sleep_memory's length, bytes: ports/nordic's SLEEP_MEMORY_LENGTH.
#define CHIP_SLEEP_MEMORY_LENGTH 256
#define CHIP_RTC_TIME_RULE CHIP_RTC_OFFSET_KEPT

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): CircuitPython 11.0.1's ports/nordic/mpconfigport.mk:13 (IN and OUT the pairs, py/circuitpy_mpconfig.mk).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 8
#define CHIP_USB_NUM_IN_ENDPOINTS 8
#define CHIP_USB_NUM_OUT_ENDPOINTS 8
