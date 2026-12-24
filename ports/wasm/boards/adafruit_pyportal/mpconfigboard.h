// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Adafruit PyPortal, simulated: identity and buses from
// ports/atmel-samd/boards/pyportal/mpconfigboard.h.
#pragma once

#define MICROPY_HW_BOARD_NAME       "Adafruit PyPortal"
#define MICROPY_HW_MCU_NAME         "samd51j20"
#define CIRCUITPY_BOARD_ID          "pyportal"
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

// As the real board's mpconfigboard.h: the USB pins aren't in microcontroller.pin.
#define IGNORE_PIN_PA24     1
#define IGNORE_PIN_PA25     1
// The pins the real board keeps in use from the start (common-hal/microcontroller/Pin.c: in use through every
// reset, so claiming one raises "... in use"): the QSPI flash (ports/atmel-samd/supervisor/qspi_flash.c: PA08-PA11 data, PB10 clock, PB11 chip select, given to the QSPI peripheral, so pin_number_is_free sees them in use).
#define CHIP_PIN_MASK_RESET_FORBIDDEN ((0xFULL << 8) | (1ULL << (32 + 10)) | (1ULL << (32 + 11)))

// The board's pool, its GC heap and port_malloc's together (the memory model): from CircuitPython 11.0.1's
// real firmware for it, built with Arm GCC 15.2.1 (xpack; its CI pins 15.3.Rel1, which isn't reachable from here): SAMD51: _ebss 0x2000A8E4 to _estack 0x2003FFF8 less 24 KB + 1 KB of stacks (11 gives the PyPortal
// its AirLift's networking and the web workflow, whose buffers take 28 KB more than 10.3.2's 221,360).
#define CIRCUITPY_WASM_POOL_SIZE (193300)

// The status LED, as the real board's mpconfigboard.h names it (CircuitPython 11.0.1, as 10.3.2).
#define MICROPY_HW_LED_STATUS (&pin_PA27)
#define MICROPY_HW_NEOPIXEL (&pin_PB22)

// The ESP32 running nina-fw, on board.SPI().
#define CIRCUITPY_AIRLIFT_CS (&pin_PB14)
#define CIRCUITPY_AIRLIFT_BUSY (&pin_PB16)
#define CIRCUITPY_AIRLIFT_RESET (&pin_PB17)
#define CIRCUITPY_AIRLIFT_GPIO0 (&pin_PB15)

// CIRCUITPY as large as the real board's (8188 KB): its 8 MB QSPI flash less the last 4 KB sector, external_flash.c's scratch sector
// (supervisor/shared/external_flash: supervisor_flash_get_block_count).
#define WASM_FAT_DRIVE_KB 8188
