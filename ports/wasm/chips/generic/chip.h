// SPDX-License-Identifier: MIT
#pragma once
#define GPIO_MAX_PINS 48

// microcontroller.cpu.uid's length (and the USB serial number's): no real chip; as SAMD.
#define CHIP_UID_LENGTH 16

// Through a chip reset (port/chip_reset.c, D36): No real chip: as the ESP32-S2 (its watchdog family; the MagTag's chip until 443).
#define CHIP_SLEEP_MEMORY_KEPT(kind) ((kind) != CHIP_RESET_BUTTON)
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_CONTINUES

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): no real chip: most chips' 8 (the SAMD, RP2 and nRF ports).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 8
#define CHIP_USB_NUM_IN_ENDPOINTS 8
#define CHIP_USB_NUM_OUT_ENDPOINTS 8
