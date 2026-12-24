// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Adafruit Feather RP2040 RFM (RFM95 LoRa or RFM69), simulated.  From
// ports/raspberrypi/boards/adafruit_feather_rp2040_rfm.
#pragma once

#define MICROPY_HW_BOARD_NAME       "Adafruit Feather RP2040 RFM"
#define MICROPY_HW_MCU_NAME         "rp2040"
#define CIRCUITPY_BOARD_ID          "adafruit_feather_rp2040_rfm"
#define WASM_SYS_PLATFORM           "RP2040"
#define CIRCUITPY_MUTABLE_BOARD     (0)

#define MICROPY_HW_NEOPIXEL         (&pin_GPIO4)

#define DEFAULT_I2C_BUS_SCL (&pin_GPIO3)
#define DEFAULT_I2C_BUS_SDA (&pin_GPIO2)
#define DEFAULT_SPI_BUS_SCK (&pin_GPIO14)
#define DEFAULT_SPI_BUS_MOSI (&pin_GPIO15)
#define DEFAULT_SPI_BUS_MISO (&pin_GPIO8)
#define DEFAULT_UART_BUS_RX (&pin_GPIO1)
#define DEFAULT_UART_BUS_TX (&pin_GPIO0)

// board.I2C(), board.SPI() (the radio's bus), board.UART() on those pins.
#define CIRCUITPY_BOARD_I2C         (1)
#define CIRCUITPY_BOARD_I2C_PIN     {{ .scl = DEFAULT_I2C_BUS_SCL, .sda = DEFAULT_I2C_BUS_SDA }}
#define CIRCUITPY_BOARD_SPI         (1)
#define CIRCUITPY_BOARD_SPI_PIN     {{ .clock = DEFAULT_SPI_BUS_SCK, .mosi = DEFAULT_SPI_BUS_MOSI, .miso = DEFAULT_SPI_BUS_MISO }}
#define CIRCUITPY_BOARD_UART        (1)
#define CIRCUITPY_BOARD_UART_PIN    {{ .tx = DEFAULT_UART_BUS_TX, .rx = DEFAULT_UART_BUS_RX }}
// (CIRCUITPY_BUSDEVICE comes from the board's modules, variants/browser/mpconfigvariant_modules.mk, as every board's: a
// definition here too was redefined in each of 1,317 files, -Wmacro-redefined, found by the warning census 2026-11-28.)

// RP2040 builds use single-precision floats.
#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// The board's pool, its GC heap and port_malloc's together (the memory model): from CircuitPython 11.0.1's
// real firmware for it, built with Arm GCC 15.2.1 (xpack; its CI pins 15.3.Rel1, which isn't reachable from here): RP2040: _ld_cp_dynamic_mem_start 0x200121AC to _end 0x20041000 less 24 KB + 1 KB.
#define CIRCUITPY_WASM_POOL_SIZE (166484)

// CIRCUITPY as large as the real board's (7168 KB): its 8 MB flash less the firmware's 1020 KB and the 4 KB NVM before it
// (ports/raspberrypi/mpconfigport.h, CIRCUITPY_CIRCUITPY_DRIVE_START_ADDR).
#define WASM_FAT_DRIVE_KB 7168
