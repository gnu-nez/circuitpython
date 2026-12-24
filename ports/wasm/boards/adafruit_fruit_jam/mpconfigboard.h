// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// Adafruit Fruit Jam (RP2350B), simulated: as CircuitPython's own board
// (ports/raspberrypi/boards/adafruit_fruit_jam), on the port's RP2350 chip in its 80-pin package (chips/rp2350).
#pragma once

#define MICROPY_HW_BOARD_NAME       "Adafruit Fruit Jam"
#define MICROPY_HW_MCU_NAME         "rp2350b"
#define CIRCUITPY_BOARD_ID          "adafruit_fruit_jam"
#define WASM_SYS_PLATFORM           "RP2350"
#define CIRCUITPY_MUTABLE_BOARD     (0)

#define MICROPY_HW_NEOPIXEL         (&pin_GPIO32)
#define MICROPY_HW_NEOPIXEL_COUNT   (5)

#define DEFAULT_I2C_BUS_SCL (&pin_GPIO21)
#define DEFAULT_I2C_BUS_SDA (&pin_GPIO20)
#define DEFAULT_SPI_BUS_SCK (&pin_GPIO30)
#define DEFAULT_SPI_BUS_MOSI (&pin_GPIO31)
#define DEFAULT_SPI_BUS_MISO (&pin_GPIO28)
#define DEFAULT_UART_BUS_RX (&pin_GPIO9)
#define DEFAULT_UART_BUS_TX (&pin_GPIO8)
#define CIRCUITPY_BOARD_I2C         (1)
#define CIRCUITPY_BOARD_I2C_PIN     {{ .scl = DEFAULT_I2C_BUS_SCL, .sda = DEFAULT_I2C_BUS_SDA }}
#define CIRCUITPY_BOARD_SPI         (1)
#define CIRCUITPY_BOARD_SPI_PIN     {{ .clock = DEFAULT_SPI_BUS_SCK, .mosi = DEFAULT_SPI_BUS_MOSI, .miso = DEFAULT_SPI_BUS_MISO }}
#define CIRCUITPY_BOARD_UART        (1)
#define CIRCUITPY_BOARD_UART_PIN    {{ .tx = DEFAULT_UART_BUS_TX, .rx = DEFAULT_UART_BUS_RX }}

#define DEFAULT_USB_HOST_DATA_PLUS (&pin_GPIO1)
#define DEFAULT_USB_HOST_DATA_MINUS (&pin_GPIO2)
#define DEFAULT_USB_HOST_5V_POWER (&pin_GPIO11)

#define DEFAULT_DVI_BUS_CLK_DN (&pin_GPIO12)
#define DEFAULT_DVI_BUS_CLK_DP (&pin_GPIO13)
#define DEFAULT_DVI_BUS_RED_DN (&pin_GPIO14)
#define DEFAULT_DVI_BUS_RED_DP (&pin_GPIO15)
#define DEFAULT_DVI_BUS_GREEN_DN (&pin_GPIO16)
#define DEFAULT_DVI_BUS_GREEN_DP (&pin_GPIO17)
#define DEFAULT_DVI_BUS_BLUE_DN (&pin_GPIO18)
#define DEFAULT_DVI_BUS_BLUE_DP (&pin_GPIO19)

#define DEFAULT_SD_SCK (&pin_GPIO34)
#define DEFAULT_SD_MOSI (&pin_GPIO35)
#define DEFAULT_SD_MISO (&pin_GPIO36)
#define DEFAULT_SD_CS (&pin_GPIO39)
#define DEFAULT_SD_CARD_DETECT (&pin_GPIO33)
#define DEFAULT_SD_CARD_INSERTED true

#define CIRCUITPY_PSRAM_CHIP_SELECT (&pin_GPIO47)

// The ESP32-C6 running nina-fw, on board.SPI() (the simulated one: js/devices/esp32spi.mjs).  nina-fw raises ESP_IRQ
// when a socket has data.
#define CIRCUITPY_AIRLIFT_CS (&pin_GPIO46)
#define CIRCUITPY_AIRLIFT_BUSY (&pin_GPIO3)
#define CIRCUITPY_AIRLIFT_RESET (&pin_GPIO22)
#define CIRCUITPY_AIRLIFT_GPIO0 (&pin_GPIO23)

// The saves partition (a 2 MB FAT, CPSAVES, at /saves: programs write it, a computer over USB only reads it), as
// the real board's, and CIRCUITPY, in the port's flash image (port/ram_flash.c), as large as the real board's: its
// 16 MB flash (W25Q128JV) less the firmware's 1020 KB and the 4 KB NVM before the filesystems (ports/raspberrypi/
// mpconfigport.h, CIRCUITPY_CIRCUITPY_DRIVE_START_ADDR): 15 MB, the saves' 2 MB and CIRCUITPY's 13 MB.
#define CIRCUITPY_SAVES_PARTITION_SIZE (2 * 1024 * 1024)
#define WASM_FAT_DRIVE_KB 15360

#define MICROPY_FLOAT_IMPL          (MICROPY_FLOAT_IMPL_FLOAT)

// The board's internal RAM pool (port_malloc's DMA-capable pool, the memory model): from CircuitPython 11.0.1's real
// firmware for it, built with Arm GCC 15.2.1 (xpack): _ld_cp_dynamic_mem_start 0x200214A8 to _ld_cp_dynamic_mem_end
// 0x20081000 less the 24 KB stack and 1 KB exception stack.  The heap's PSRAM: WASM_RP2_PSRAM_SIZE (mpconfigboard.mk).
#define CIRCUITPY_WASM_POOL_SIZE (366424)
