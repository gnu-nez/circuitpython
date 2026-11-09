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
#define CIRCUITPY_FOURWIRE          (1)
#define CIRCUITPY_EPAPERDISPLAY     (1)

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

// sys.platform, as on the real chip (libraries check it).
#define WASM_SYS_PLATFORM           "Espressif"
