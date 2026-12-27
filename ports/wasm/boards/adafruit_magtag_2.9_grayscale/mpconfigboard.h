// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// Adafruit MagTag 2.9" Grayscale, simulated.  Force-included before the
// port's ./mpconfigboard.h, so these override its defaults.
// Board identity and pins follow ports/espressif/boards/adafruit_magtag_2.9_grayscale.

#pragma once

#define MICROPY_HW_BOARD_NAME       "Adafruit MagTag"
#define MICROPY_HW_MCU_NAME         "ESP32S2"
#define CIRCUITPY_BOARD_ID          "adafruit_magtag_2.9_grayscale"

// A real board has a fixed pin table (pins.c), not the port's mutable one.
#define CIRCUITPY_MUTABLE_BOARD     (0)

// board.I2C() / board.STEMMA_I2C(): the LIS3DH and the STEMMA QT port.
#define DEFAULT_I2C_BUS_SCL (&pin_GPIO34)
#define DEFAULT_I2C_BUS_SDA (&pin_GPIO33)

// board.DISPLAY is an EPaperDisplay on a FourWire bus (board.c).
#ifndef CIRCUITPY_FOURWIRE   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_FOURWIRE          (1)
#endif
#ifndef CIRCUITPY_EPAPERDISPLAY   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_EPAPERDISPLAY     (1)
#endif

// Single-precision floats, as on the real board (py/circuitpy_mpconfig.h);
// the port's generic board uses double precision.
#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// ESP32-S2 deep-sleep wake rules (ports/espressif/common-hal/alarm):
// only the RTC GPIOs (0-21) can wake it, pin alarms are level-only, and at
// most one low pin can be combined with high pins.  4 KB of sleep memory.
#define WASM_ALARM_DEEP_SLEEP_PINS    (0x3FFFFFull)
#define WASM_ALARM_LEVEL_ONLY         (1)
#define WASM_ALARM_ESP32S2_PIN_RULES  (1)
#define WASM_ALARM_SLEEP_MEMORY_LENGTH (4 * 1024)
#define WASM_ALARM_TOUCH_PINS         (0x7FFEull)   // the ESP32-S2's touch sensor: GPIO1-14 (on the MagTag, D10 is GPIO10)
#define WASM_INPUT_ONLY_PINS          (1ull << 46)  // the ESP32-S2's GPIO46: input only, so preserve_dios can't hold it
// boot_out.txt's "MAC:" line, as the Espressif port's port_boot_info() writes it:
// the same made-up address wifi.radio.mac_address gives (modules/network_sim/wifi.py).
#define WASM_BOOT_INFO_MAC            { 0x7c, 0xdf, 0xa1, 0x00, 0x5e, 0x01 }

// A reset pin (after code.py, as the chip sleeps), as CircuitPython's
// espressif _reset_pin and the MagTag's board.c leave it: an input with the
// pull-up on; the status LED (GPIO13) and the double-tap pin (GPIO38) pulled
// down; the speaker enable (GPIO16, pulled down on the board) with no pulls.
#define WASM_RESET_PULL_UP_PINS       (0x7FFFFFFFFFFFull)
#define WASM_RESET_PULL_DOWN_PINS     ((1ull << 13) | (1ull << 38))
#define WASM_RESET_NO_PULL_PINS       (1ull << 16)

// sys.platform, as on the real chip (libraries check it).
#define WASM_SYS_PLATFORM           "Espressif"

// The board's pool (the memory model): 2 MB, its PSRAM.  A real MagTag's figures agree (10.3.2, 2026-12-14): the
// largest bytearray it made, 2001664 bytes, is this pool's to the byte; and on 11.0.1 (2026-12-23) its IDF heap's
// largest free block at the start of code.py, 2064384 bytes, is this pool's largest free block there.
#define CIRCUITPY_WASM_POOL_SIZE (2 * 1024 * 1024)

// espidf.heap_caps_* (port/espidf.c): the IDF heap's total, and what to add to the pool's and the internal RAM's
// free bytes for its free size, from a real MagTag on 11.0.1 at the start of code.py: total 2245868 (2026-12-27),
// free 2201532 (2026-12-23 and 2026-12-27), largest free block 2064384 (the pool's own there).  FREE_EXTRA makes the
// free size the board's; the pool and internal RAM alone give 2202824.
#define WASM_ESPIDF_HEAP_TOTAL      (2245868)
#define WASM_ESPIDF_HEAP_FREE_EXTRA (-1292L)

// The status LED, as the real board's mpconfigboard.h names it (CircuitPython 11.0.1, as 10.3.2).
#define MICROPY_HW_NEOPIXEL (&pin_GPIO1)
#define CIRCUITPY_STATUS_LED_POWER (&pin_GPIO21)
#define CIRCUITPY_STATUS_LED_POWER_INVERTED (1)
#define MICROPY_HW_NEOPIXEL_COUNT (4)

// CIRCUITPY as large as the real board's (960 KB): its 4 MB flash's FAT partition, ffat (ports/espressif/esp-idf-config/partitions-4MB-no-ota.csv,
// the table a 4 MB ESP32-S2 with the UF2 bootloader uses: tools/flash_layout.py).
#define WASM_FAT_DRIVE_KB 960
