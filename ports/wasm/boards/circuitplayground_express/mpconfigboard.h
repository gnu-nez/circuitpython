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

// A full build, as CircuitPython's real CPX is (CIRCUITPY_FULL_BUILD=1: ports/atmel-samd turns the SAMD21's modules off
// one by one instead, the list in mpconfigboard.mk) ...
#define CIRCUITPY_FULL_BUILD        (1)
// ... with the SAMD21's own language settings, as ports/atmel-samd/mpconfigport.h's #ifdef SAMD21 block has them (no
// complex numbers, NotImplemented, function attributes, reversed special methods, deque or OrderedDict; a short errno
// list; no exFAT, no FAT32 formatting).  (An earlier comment here said the real CPX has complex and deque: its real
// configuration, tools/real_mpconfig.py, says not.)
#define MICROPY_PY_BUILTINS_COMPLEX                 (0)
#define MICROPY_PY_BUILTINS_NOTIMPLEMENTED          (0)
#define MICROPY_PY_FUNCTION_ATTRS                   (0)
#define MICROPY_PY_REVERSE_SPECIAL_METHODS          (0)
#define MICROPY_PY_COLLECTIONS_DEQUE                (0)
#define MICROPY_PY_COLLECTIONS_ORDEREDDICT          (0)
#define MICROPY_PY_BUILTINS_POW3                    (0)     // (the real CPX's: tools/real_mpconfig.py)
// (py/circuitpy_mpconfig.h defines deque's iteration and subscripts inside its #ifndef MICROPY_PY_COLLECTIONS_DEQUE,
// which the SAMD21's setting skips, so MicroPython's core-level 0; io.IOBase follows CIRCUITPY_IO_IOBASE, off there.)
#define MICROPY_PY_COLLECTIONS_DEQUE_ITER           (0)
#define MICROPY_PY_COLLECTIONS_DEQUE_SUBSCR         (0)
#define MICROPY_PY_IO_IOBASE                        (0)
#define MICROPY_PY_ERRNO_LIST \
    X(EPERM) \
    X(ENOENT) \
    X(EIO) \
    X(EAGAIN) \
    X(ENOMEM) \
    X(EACCES) \
    X(EEXIST) \
    X(ENODEV) \
    X(EISDIR) \
    X(EINVAL) \

#define MICROPY_FATFS_EXFAT                         (0)
#define MICROPY_FATFS_MKFS_FAT32                    (0)
#define MICROPY_QSTR_BYTES_IN_HASH                  (0)     // (the real CPX's: tools/real_mpconfig.py)
// No async/await on the SAMD21 (ports/atmel-samd/mpconfigport.mk: MICROPY_PY_ASYNC_AWAIT ?= 0), so neither asyncio nor
// select (mpconfigport.h follows CircuitPython's chain from it).
#define MICROPY_PY_ASYNC_AWAIT      (0)

// As the real board's mpconfigboard.h: the USB pins aren't in microcontroller.pin.
#define IGNORE_PIN_PA24     1
#define IGNORE_PIN_PA25     1
// The pins the real board keeps in use from the start (common-hal/microcontroller/Pin.c: in use through every
// reset, so claiming one raises "... in use"): the SPI flash, as its supervisor keeps it (SPI_FLASH_MISO PA16, MOSI PA20, SCK PA21: the bus never reset; CS PB22: an output never reset).
#define CHIP_PIN_MASK_RESET_FORBIDDEN ((1ULL << 16) | (1ULL << 20) | (1ULL << 21) | (1ULL << (32 + 22)))

// The board's pool, its GC heap and port_malloc's together (the memory model): from CircuitPython 11.0.1's
// real firmware for it, built with Arm GCC 15.2.1 (xpack; its CI pins 15.3.Rel1, which isn't reachable from here): SAMD21: _ebss 0x20001B70 to _estack 0x20007FF8 less 3,584 + 1,024 of stacks.
#define CIRCUITPY_WASM_POOL_SIZE (21128)
// The Python stack the VM takes from it: the SAMD port's for the SAMD21 (ports/atmel-samd/mpconfigport.h:107-110,
// "on SAMD21, keep it at previous lower value"), not CircuitPython 10's 2,048.
#define CIRCUITPY_PYSTACK_SIZE 1536

// The status LED, as the real board's mpconfigboard.h names it (CircuitPython 11.0.1, as 10.3.2).
#define MICROPY_HW_LED_STATUS (&pin_PA17)
#define MICROPY_HW_NEOPIXEL (&pin_PB23)
#define MICROPY_HW_NEOPIXEL_COUNT (10)

// CIRCUITPY as large as the real board's (2044 KB): its 2 MB SPI flash less the last 4 KB sector, external_flash.c's scratch sector
// (supervisor/shared/external_flash: supervisor_flash_get_block_count).
#define WASM_FAT_DRIVE_KB 2044
