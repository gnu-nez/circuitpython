// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// Raspberry Pi Pico 2 W (RP2350A, CYW43439 Wi-Fi), simulated: as CircuitPython's own board
// (ports/raspberrypi/boards/raspberry_pi_pico2_w), on the port's RP2350 chip (chips/rp2350).
#pragma once

#define MICROPY_HW_BOARD_NAME       "Raspberry Pi Pico 2 W"
#define MICROPY_HW_MCU_NAME         "rp2350a"
#define CIRCUITPY_BOARD_ID          "raspberry_pi_pico2_w"
#define WASM_SYS_PLATFORM           "RP2350"
#define CIRCUITPY_MUTABLE_BOARD     (0)

// The status LED: the CYW43439's GPIO0, as on the board.
#define MICROPY_HW_LED_STATUS       (&pin_CYW0)

// board.I2C() and board.STEMMA_I2C(): GP5 (SCL), GP4 (SDA); board.SPI(): GP18 (SCK), GP19 (MOSI), GP16 (MISO);
// board.UART(): GP0 (TX), GP1 (RX).  CircuitPython 11 gave the Pico boards board.SPI() and board.UART() (and
// board.I2C(); STEMMA_I2C stays as the same bus), as its raspberry_pi_pico2_w/mpconfigboard.h and pins.c have them.
#define DEFAULT_I2C_BUS_SCL (&pin_GPIO5)
#define DEFAULT_I2C_BUS_SDA (&pin_GPIO4)
#define DEFAULT_SPI_BUS_SCK (&pin_GPIO18)
#define DEFAULT_SPI_BUS_MOSI (&pin_GPIO19)
#define DEFAULT_SPI_BUS_MISO (&pin_GPIO16)
#define DEFAULT_UART_BUS_TX (&pin_GPIO0)
#define DEFAULT_UART_BUS_RX (&pin_GPIO1)
#define CIRCUITPY_BOARD_I2C         (1)
#define CIRCUITPY_BOARD_I2C_PIN     {{ .scl = DEFAULT_I2C_BUS_SCL, .sda = DEFAULT_I2C_BUS_SDA }}
#define CIRCUITPY_BOARD_SPI         (1)
#define CIRCUITPY_BOARD_SPI_PIN     {{ .clock = DEFAULT_SPI_BUS_SCK, .mosi = DEFAULT_SPI_BUS_MOSI, .miso = DEFAULT_SPI_BUS_MISO }}
#define CIRCUITPY_BOARD_UART        (1)
#define CIRCUITPY_BOARD_UART_PIN    {{ .tx = DEFAULT_UART_BUS_TX, .rx = DEFAULT_UART_BUS_RX }}

#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// The board's pool, its GC heap and port_malloc's together (the memory model): from CircuitPython 11.0.1's
// real firmware for it, built with Arm GCC 15.2.1 (xpack; its CI pins 15.3.Rel1, which isn't reachable from here): RP2350: _ld_cp_dynamic_mem_start 0x20014D48 to _end 0x20081000 less 24 KB + 1 KB.
#define CIRCUITPY_WASM_POOL_SIZE (417464)

// CIRCUITPY as large as the real board's (2556 KB): its 4 MB flash less the firmware's 1536 KB (its board's
// CIRCUITPY_FIRMWARE_SIZE, the Wi-Fi chip's firmware with it) and the 4 KB NVM before it
// (ports/raspberrypi/mpconfigport.h, CIRCUITPY_CIRCUITPY_DRIVE_START_ADDR).
#define WASM_FAT_DRIVE_KB 2556
