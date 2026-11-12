// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Adafruit PyPortal, simulated: identity and buses from
// ports/atmel-samd/boards/pyportal/mpconfigboard.h.
#pragma once

#define MICROPY_HW_BOARD_NAME       "Adafruit PyPortal Titano"
#define MICROPY_HW_MCU_NAME         "samd51j20"
#define CIRCUITPY_BOARD_ID          "pyportal_titano"
#define WASM_SYS_PLATFORM           "MicroChip SAMD51"
#define CIRCUITPY_MUTABLE_BOARD     (0)

#define DEFAULT_I2C_BUS_SCL (&pin_PB03)
#define DEFAULT_I2C_BUS_SDA (&pin_PB02)
#define DEFAULT_SPI_BUS_SCK (&pin_PA13)
#define DEFAULT_SPI_BUS_MOSI (&pin_PA12)
#define DEFAULT_SPI_BUS_MISO (&pin_PA14)

#define CIRCUITPY_BOARD_SPI         (1)
#define WASM_BOARD_NO_UART          (1)     // no board.UART(): its UART pins go to the ESP32

// SAMD51 builds use single-precision floats, as the real board.
#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// An SD card slot: a fresh drive gets /sd, the mount point (port/port_step.c).
#define WASM_SD_SLOT (1)
