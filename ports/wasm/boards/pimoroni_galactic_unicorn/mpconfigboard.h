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

// The board's pool, its GC heap and port_malloc's together (the memory model): CircuitPython has no board for it, so
// from this fork's own (ports/raspberrypi/boards/pimoroni_galactic_unicorn, on 11.0.1), built with Arm GCC 15.2.1 (xpack;
// CircuitPython's CI pins 15.3.Rel1, which isn't reachable from here): RP2040, 0x2000E450 to 0x20041000 less 25 KB.
#define CIRCUITPY_WASM_POOL_SIZE (182192)

// The status LED: CircuitPython has no board for it, so as this fork's own (ports/raspberrypi/boards/
// pimoroni_galactic_unicorn), the Pico W's: its LED on the CYW43.
#define MICROPY_HW_LED_STATUS (&pin_CYW0)

// CIRCUITPY as large as the real board's (508 KB): the Pico W's 2 MB flash less the firmware's 1536 KB (a Pico W's
// CIRCUITPY_FIRMWARE_SIZE, the Wi-Fi chip's firmware with it) and the 4 KB NVM before it
// (ports/raspberrypi/mpconfigport.h, CIRCUITPY_CIRCUITPY_DRIVE_START_ADDR).
#define WASM_FAT_DRIVE_KB 508
