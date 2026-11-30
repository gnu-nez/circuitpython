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

// board.I2C() and board.STEMMA_I2C(): GP5 (SCL), GP4 (SDA).  No board.SPI() or board.UART().
#define DEFAULT_I2C_BUS_SCL (&pin_GPIO5)
#define DEFAULT_I2C_BUS_SDA (&pin_GPIO4)
#define WASM_BOARD_NO_UART          (1)

#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// The board's pool, its GC heap and port_malloc's together (the memory model, TODO M): from CircuitPython 10.3.2's
// real firmware for it, built with the Arm toolchain its CI pins (15.2.Rel1): RP2350: _ld_cp_dynamic_mem_start 0x200140DC to _end 0x20081000 less 24 KB + 1 KB.
#define CIRCUITPY_WASM_POOL_SIZE (420644)
