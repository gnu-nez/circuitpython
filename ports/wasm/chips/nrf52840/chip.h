// SPDX-License-Identifier: MIT
#pragma once
#define GPIO_MAX_PINS 48

// microcontroller.cpu.uid's length (and the USB serial number's): FICR DEVICEID, 64 bits (ports/nordic: 8).
#define CHIP_UID_LENGTH 8

// Through a chip reset (port/chip_reset.c, D36): nRF52840: sleep_memory and the RTC's offset in .uninitialized RAM, kept through every reset; the ticks start again, the time counting on from the offset.
#define CHIP_SLEEP_MEMORY_KEPT(kind) (1)
#define CHIP_RTC_TIME_RULE CHIP_RTC_OFFSET_KEPT
