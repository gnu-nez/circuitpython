// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Pimoroni Galactic Unicorn, simulated (an RP2040 Pico W on board).
#pragma once

#define MICROPY_HW_BOARD_NAME       "Pimoroni Galactic Unicorn"
#define MICROPY_HW_MCU_NAME         "rp2040"
#define CIRCUITPY_BOARD_ID          "pimoroni_galactic_unicorn"
#define WASM_SYS_PLATFORM           "RP2040"
#define CIRCUITPY_MUTABLE_BOARD     (0)

#define DEFAULT_I2C_BUS_SCL (&pin_GPIO5)
#define DEFAULT_I2C_BUS_SDA (&pin_GPIO4)
#define DEFAULT_SPI_BUS_SCK (&pin_GPIO18)
#define DEFAULT_SPI_BUS_MOSI (&pin_GPIO19)
#define DEFAULT_SPI_BUS_MISO (&pin_GPIO16)
#define WASM_BOARD_NO_UART          (1)

// RP2040 builds use single-precision floats.
#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// The board's pool, its GC heap and port_malloc's together (the memory model, TODO M): CircuitPython 10.3.2 has no
// firmware for it, so the Pico W's (raspberry_pi_pico_w, built with the Arm toolchain its CI pins, 15.2.Rel1): an educated guess (no such board in 10.3.2; the user, 2026-11-30): the Pico W's, RP2040, 0x2000E01C to 0x20041000 less 25 KB.
#define CIRCUITPY_WASM_POOL_SIZE (183268)

// The status LED (the status LED, TODO L2): CircuitPython 10.3.2 has no definition for it, so the Pico W's, its LED on
// the CYW43 (raspberry_pi_pico_w's mpconfigboard.h): an educated guess, as its memory (the user, 2026-11-30).
#define MICROPY_HW_LED_STATUS (&pin_CYW0)
