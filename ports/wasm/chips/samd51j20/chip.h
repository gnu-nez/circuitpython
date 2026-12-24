// SPDX-License-Identifier: MIT
#pragma once
// PB31 is pin 63, so 64 slots.
#define GPIO_MAX_PINS 64

// microcontroller.cpu.uid's length (and the USB serial number's): the SAMD51 serial number: 128 bits (ports/atmel-samd: 16).
#define CHIP_UID_LENGTH 16

// microcontroller.cpu.frequency at power-on: ports/atmel-samd: CONF_CPU_FREQUENCY (asf4_conf/samd51).
#define CHIP_CPU_FREQUENCY_HZ (120000000)

// Through a chip reset (port/chip_reset.c): SAMD51: sleep_memory is backup RAM, kept through every reset (alarm_sleep_memory_reset is empty); the RTC software-reset at every boot (supervisor/port.c rtc_init), the time back to 2000.
#define CHIP_SLEEP_MEMORY_KEPT(kind) (1)
// alarm.sleep_memory's length, bytes: ports/atmel-samd's BKUPRAM_SIZE: the SAMD51's 8 KB backup RAM.
#define CHIP_SLEEP_MEMORY_LENGTH 8192
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_RESTARTS

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): CircuitPython 11.0.1's ports/atmel-samd/mpconfigport.mk:8 (IN and OUT the pairs, py/circuitpy_mpconfig.mk).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 8
#define CHIP_USB_NUM_IN_ENDPOINTS 8
#define CHIP_USB_NUM_OUT_ENDPOINTS 8
