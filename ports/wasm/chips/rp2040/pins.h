// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// RP2040: GPIO0-GPIO29 (GPIO26-29 are also the ADC inputs).
// CHIP_PIN(name, number): the chip's pins, as microcontroller.pin names them.
CHIP_PIN(GPIO0, 0)
CHIP_PIN(GPIO1, 1)
CHIP_PIN(GPIO2, 2)
CHIP_PIN(GPIO3, 3)
CHIP_PIN(GPIO4, 4)
CHIP_PIN(GPIO5, 5)
CHIP_PIN(GPIO6, 6)
CHIP_PIN(GPIO7, 7)
CHIP_PIN(GPIO8, 8)
CHIP_PIN(GPIO9, 9)
CHIP_PIN(GPIO10, 10)
CHIP_PIN(GPIO11, 11)
CHIP_PIN(GPIO12, 12)
CHIP_PIN(GPIO13, 13)
CHIP_PIN(GPIO14, 14)
CHIP_PIN(GPIO15, 15)
CHIP_PIN(GPIO16, 16)
CHIP_PIN(GPIO17, 17)
CHIP_PIN(GPIO18, 18)
CHIP_PIN(GPIO19, 19)
CHIP_PIN(GPIO20, 20)
CHIP_PIN(GPIO21, 21)
CHIP_PIN(GPIO22, 22)
CHIP_PIN(GPIO23, 23)
CHIP_PIN(GPIO24, 24)
CHIP_PIN(GPIO25, 25)
CHIP_PIN(GPIO26, 26)
CHIP_PIN(GPIO27, 27)
CHIP_PIN(GPIO28, 28)
CHIP_PIN(GPIO29, 29)

#if CIRCUITPY_CYW43
// A Pico W's CYW43439 pins (CYW0 the LED, CYW1 SMPS mode, CYW2 VBUS sense), as the RP2 port has them only where
// CIRCUITPY_CYW43 is on: cyw43.CywPin objects, common-hal/microcontroller/Pin.c defining CHIP_CYW_PIN; anywhere else
// they're plain pins.
#ifndef CHIP_CYW_PIN
#define CHIP_CYW_PIN(name, n) CHIP_PIN(name, n)
#define CHIP_CYW_PIN_DEFAULTED
#endif
CHIP_CYW_PIN(CYW0, 30)
CHIP_CYW_PIN(CYW1, 31)
CHIP_CYW_PIN(CYW2, 32)
#ifdef CHIP_CYW_PIN_DEFAULTED
#undef CHIP_CYW_PIN
#undef CHIP_CYW_PIN_DEFAULTED
#endif
#endif
