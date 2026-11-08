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
