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
