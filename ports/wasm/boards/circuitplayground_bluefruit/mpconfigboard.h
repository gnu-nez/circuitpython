// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Adafruit Circuit Playground Bluefruit (nRF52840), simulated.  From
// ports/nordic/boards/circuitplayground_bluefruit.
#pragma once

#define MICROPY_HW_BOARD_NAME       "Adafruit Circuit Playground Bluefruit"
#define MICROPY_HW_MCU_NAME         "nRF52840"
#define CIRCUITPY_BOARD_ID          "circuitplayground_bluefruit"
#define WASM_SYS_PLATFORM           "nRF52840"
#define CIRCUITPY_MUTABLE_BOARD     (0)

#define MICROPY_HW_LED_STATUS       (&pin_P1_14)
#define MICROPY_HW_NEOPIXEL         (&pin_P0_13)
#define MICROPY_HW_NEOPIXEL_COUNT   (10)

#define DEFAULT_I2C_BUS_SCL         (&pin_P0_04)
#define DEFAULT_I2C_BUS_SDA         (&pin_P0_05)
#define DEFAULT_SPI_BUS_SCK         (&pin_P0_02)
#define DEFAULT_SPI_BUS_MOSI        (&pin_P0_03)
#define DEFAULT_SPI_BUS_MISO        (&pin_P0_29)
#define DEFAULT_UART_BUS_RX         (&pin_P0_30)
#define DEFAULT_UART_BUS_TX         (&pin_P0_14)

#define CIRCUITPY_BOARD_I2C         (1)
#define CIRCUITPY_BOARD_I2C_PIN     {{ .scl = DEFAULT_I2C_BUS_SCL, .sda = DEFAULT_I2C_BUS_SDA }}
#define CIRCUITPY_BOARD_SPI         (1)
#define CIRCUITPY_BOARD_SPI_PIN     {{ .clock = DEFAULT_SPI_BUS_SCK, .mosi = DEFAULT_SPI_BUS_MOSI, .miso = DEFAULT_SPI_BUS_MISO }}
#define CIRCUITPY_BOARD_UART        (1)
#define CIRCUITPY_BOARD_UART_PIN    {{ .tx = DEFAULT_UART_BUS_TX, .rx = DEFAULT_UART_BUS_RX }}

// nRF52840 builds use single-precision floats.
#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// sys.stdin.buffer and sys.stdout.buffer, as ports/nordic/mpconfigport.h sets them (the only port here that does).
#define MICROPY_PY_SYS_STDIO_BUFFER                 (1)

// The board's pool, its GC heap and port_malloc's together (the memory model): from CircuitPython 11.0.1's
// real firmware for it, built with Arm GCC 15.2.1 (xpack; its CI pins 15.3.Rel1, which isn't reachable from here): nRF52840: _euninitialized 0x20017C2C to _estack 0x20040000 less 24 KB + 1 KB.
#define CIRCUITPY_WASM_POOL_SIZE (139220)

// CIRCUITPY as large as the real board's (2044 KB): its 2 MB QSPI flash less the last 4 KB sector, external_flash.c's scratch sector
// (supervisor/shared/external_flash: supervisor_flash_get_block_count).
#define WASM_FAT_DRIVE_KB 2044
