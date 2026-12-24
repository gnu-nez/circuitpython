// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT

#pragma once

// ESP32-S2: GPIO0-21 and GPIO26-46 (pins.h).
#define GPIO_MAX_PINS 48

// The pins CircuitPython never lets go of on an ESP32-S2 (ports/espressif/common-hal/microcontroller/Pin.c's
// pin_mask_reset_forbidden, as the MagTag's release firmware builds it): in use from the start and through every
// reset, so claiming one raises "... in use".  USB D- and D+, GPIO19 and GPIO20 (CIRCUITPY_USB_DEVICE); the PSRAM's
// chip select, GPIO26 (the MagTag's 2 MB PSRAM: CONFIG_SPIRAM, which ESP-IDF also defines under the name Pin.c tests,
// CONFIG_ESP32S2_SPIRAM_SUPPORT, through components/esp_hw_support/sdkconfig.rename.esp32s2); the SPI flash, GPIO27-32.
// Not the console UART's GPIO43 and GPIO44 (the release firmware has no console: CONFIG_ESP_CONSOLE_NONE, in
// sdkconfig-opt.defaults) nor octal PSRAM's GPIO33-37 (the MagTag's is quad).  A board whose chip differs (no PSRAM)
// defines its own before this.
#ifndef CHIP_PIN_MASK_RESET_FORBIDDEN
#define CHIP_PIN_MASK_RESET_FORBIDDEN ((1ULL << 19) | (1ULL << 20) | (0x7FULL << 26))
#endif

// microcontroller.cpu.uid's length (and the USB serial number's): the chip's base MAC (ports/espressif: 6, esp_efuse_mac_get_default): the same bytes as the Wi-Fi station MAC.
#define CHIP_UID_LENGTH 6

// microcontroller.cpu.frequency at power-on: ports/espressif: CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_240 (esp-idf-config/sdkconfig-esp32s2.defaults).
#define CHIP_CPU_FREQUENCY_HZ (240000000)
#define CHIP_UID_IS_BASE_MAC 1

// Through a chip reset (port/chip_reset.c): An ESP32-S2's (ports/espressif/common-hal/alarm/SleepMemory.c): the RTC domain, so sleep_memory, RTC memory and the time, survives a software reset, the watchdog and a deep-sleep wake, not the RESET button (an EN reset).
#define CHIP_SLEEP_MEMORY_KEPT(kind) ((kind) != CHIP_RESET_BUTTON)
// alarm.sleep_memory's length, bytes: ports/espressif's SLEEP_MEMORY_LENGTH for the ESP32-S2.
#define CHIP_SLEEP_MEMORY_LENGTH (4 * 1024)
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_CONTINUES

// USB endpoints (simulated safe mode's check, port/usb_device_sim.c): CircuitPython 11.0.1's ports/espressif/mpconfigport.mk:413-415 (IN and OUT 5 and 7).
#define CHIP_USB_NUM_ENDPOINT_PAIRS 7
#define CHIP_USB_NUM_IN_ENDPOINTS 5
#define CHIP_USB_NUM_OUT_ENDPOINTS 7
