// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Adafruit Circuit Playground Express, simulated: the board's identity and
// buses from ports/atmel-samd/boards/circuitplayground_express/mpconfigboard.h.
#pragma once

#define MICROPY_HW_BOARD_NAME       "Adafruit CircuitPlayground Express"
#define MICROPY_HW_MCU_NAME         "samd21g18"
#define CIRCUITPY_BOARD_ID          "circuitplayground_express"
#define CIRCUITPY_MUTABLE_BOARD     (0)

#define DEFAULT_I2C_BUS_SCL (&pin_PB03)
#define DEFAULT_I2C_BUS_SDA (&pin_PB02)
#define DEFAULT_SPI_BUS_SCK (&pin_PA05)
#define DEFAULT_SPI_BUS_MOSI (&pin_PA07)
#define DEFAULT_SPI_BUS_MISO (&pin_PA06)
#define DEFAULT_UART_BUS_RX (&pin_PB09)
#define DEFAULT_UART_BUS_TX (&pin_PB08)

// board.I2C(), board.SPI(), board.UART() on those pins.
#define CIRCUITPY_BOARD_I2C         (1)
#define CIRCUITPY_BOARD_I2C_PIN     {{ .scl = DEFAULT_I2C_BUS_SCL, .sda = DEFAULT_I2C_BUS_SDA }}
#define CIRCUITPY_BOARD_SPI         (1)
#define CIRCUITPY_BOARD_SPI_PIN     {{ .clock = DEFAULT_SPI_BUS_SCK, .mosi = DEFAULT_SPI_BUS_MOSI, .miso = DEFAULT_SPI_BUS_MISO }}
#define CIRCUITPY_BOARD_UART        (1)
#define CIRCUITPY_BOARD_UART_PIN    {{ .tx = DEFAULT_UART_BUS_TX, .rx = DEFAULT_UART_BUS_RX }}
#define CIRCUITPY_BUSDEVICE         (1)     // adafruit_bus_device built in, as on the real board

// SAMD21 builds use single-precision floats and MPZ long ints, as the real board.
#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// sys.platform, as on the real chip (libraries check it).
#define WASM_SYS_PLATFORM           "Atmel SAMD21"

// The SAMD21 build isn't a full build (its mpconfigboard.mk): fewer language
// features, terse errors, no exception chaining (mpconfigport.h).
// A full build, as CircuitPython's real CPX is (CIRCUITPY_FULL_BUILD=1: ports/atmel-samd turns the SAMD21's
// modules off one by one instead, the list in mpconfigboard.mk), so the language's features are a full build's
// (complex, frozenset, str.center, deque, ...: with 0 here the port's CPX had them off, where the board has them).
#define CIRCUITPY_FULL_BUILD        (1)
// No async/await on the SAMD21 (ports/atmel-samd/mpconfigport.mk: MICROPY_PY_ASYNC_AWAIT ?= 0), so neither asyncio nor
// select (mpconfigport.h follows CircuitPython's chain from it).
#define MICROPY_PY_ASYNC_AWAIT      (0)

