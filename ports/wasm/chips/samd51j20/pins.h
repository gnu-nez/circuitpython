// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// SAMD51J20A (64 pins): PA00-PA25, PA27, PA30, PA31, PB00-PB17, PB22, PB23, PB30, PB31.
// Numbers as the atmel-samd port: PAxx = xx, PBxx = 32 + xx.
// CHIP_PIN(name, number): the chip's pins, as microcontroller.pin names them.  Each guarded as CircuitPython's
// table guards it (ports/atmel-samd/common-hal/microcontroller/__init__.c: !defined(IGNORE_PIN_xx)), so a board's
// mpconfigboard.h leaves out what the real board does (the USB pins PA24 and PA25 on the CPX and the PyPortals).
#if !defined(IGNORE_PIN_PA00)
CHIP_PIN(PA00, 0)
#endif
#if !defined(IGNORE_PIN_PA01)
CHIP_PIN(PA01, 1)
#endif
#if !defined(IGNORE_PIN_PA02)
CHIP_PIN(PA02, 2)
#endif
#if !defined(IGNORE_PIN_PA03)
CHIP_PIN(PA03, 3)
#endif
#if !defined(IGNORE_PIN_PA04)
CHIP_PIN(PA04, 4)
#endif
#if !defined(IGNORE_PIN_PA05)
CHIP_PIN(PA05, 5)
#endif
#if !defined(IGNORE_PIN_PA06)
CHIP_PIN(PA06, 6)
#endif
#if !defined(IGNORE_PIN_PA07)
CHIP_PIN(PA07, 7)
#endif
#if !defined(IGNORE_PIN_PA08)
CHIP_PIN(PA08, 8)
#endif
#if !defined(IGNORE_PIN_PA09)
CHIP_PIN(PA09, 9)
#endif
#if !defined(IGNORE_PIN_PA10)
CHIP_PIN(PA10, 10)
#endif
#if !defined(IGNORE_PIN_PA11)
CHIP_PIN(PA11, 11)
#endif
#if !defined(IGNORE_PIN_PA12)
CHIP_PIN(PA12, 12)
#endif
#if !defined(IGNORE_PIN_PA13)
CHIP_PIN(PA13, 13)
#endif
#if !defined(IGNORE_PIN_PA14)
CHIP_PIN(PA14, 14)
#endif
#if !defined(IGNORE_PIN_PA15)
CHIP_PIN(PA15, 15)
#endif
#if !defined(IGNORE_PIN_PA16)
CHIP_PIN(PA16, 16)
#endif
#if !defined(IGNORE_PIN_PA17)
CHIP_PIN(PA17, 17)
#endif
#if !defined(IGNORE_PIN_PA18)
CHIP_PIN(PA18, 18)
#endif
#if !defined(IGNORE_PIN_PA19)
CHIP_PIN(PA19, 19)
#endif
#if !defined(IGNORE_PIN_PA20)
CHIP_PIN(PA20, 20)
#endif
#if !defined(IGNORE_PIN_PA21)
CHIP_PIN(PA21, 21)
#endif
#if !defined(IGNORE_PIN_PA22)
CHIP_PIN(PA22, 22)
#endif
#if !defined(IGNORE_PIN_PA23)
CHIP_PIN(PA23, 23)
#endif
#if !defined(IGNORE_PIN_PA24)
CHIP_PIN(PA24, 24)
#endif
#if !defined(IGNORE_PIN_PA25)
CHIP_PIN(PA25, 25)
#endif
#if !defined(IGNORE_PIN_PA27)
CHIP_PIN(PA27, 27)
#endif
#if !defined(IGNORE_PIN_PA30)
CHIP_PIN(PA30, 30)
#endif
#if !defined(IGNORE_PIN_PA31)
CHIP_PIN(PA31, 31)
#endif
#if !defined(IGNORE_PIN_PB00)
CHIP_PIN(PB00, 32)
#endif
#if !defined(IGNORE_PIN_PB01)
CHIP_PIN(PB01, 33)
#endif
#if !defined(IGNORE_PIN_PB02)
CHIP_PIN(PB02, 34)
#endif
#if !defined(IGNORE_PIN_PB03)
CHIP_PIN(PB03, 35)
#endif
#if !defined(IGNORE_PIN_PB04)
CHIP_PIN(PB04, 36)
#endif
#if !defined(IGNORE_PIN_PB05)
CHIP_PIN(PB05, 37)
#endif
#if !defined(IGNORE_PIN_PB06)
CHIP_PIN(PB06, 38)
#endif
#if !defined(IGNORE_PIN_PB07)
CHIP_PIN(PB07, 39)
#endif
#if !defined(IGNORE_PIN_PB08)
CHIP_PIN(PB08, 40)
#endif
#if !defined(IGNORE_PIN_PB09)
CHIP_PIN(PB09, 41)
#endif
#if !defined(IGNORE_PIN_PB10)
CHIP_PIN(PB10, 42)
#endif
#if !defined(IGNORE_PIN_PB11)
CHIP_PIN(PB11, 43)
#endif
#if !defined(IGNORE_PIN_PB12)
CHIP_PIN(PB12, 44)
#endif
#if !defined(IGNORE_PIN_PB13)
CHIP_PIN(PB13, 45)
#endif
#if !defined(IGNORE_PIN_PB14)
CHIP_PIN(PB14, 46)
#endif
#if !defined(IGNORE_PIN_PB15)
CHIP_PIN(PB15, 47)
#endif
#if !defined(IGNORE_PIN_PB16)
CHIP_PIN(PB16, 48)
#endif
#if !defined(IGNORE_PIN_PB17)
CHIP_PIN(PB17, 49)
#endif
#if !defined(IGNORE_PIN_PB22)
CHIP_PIN(PB22, 54)
#endif
#if !defined(IGNORE_PIN_PB23)
CHIP_PIN(PB23, 55)
#endif
#if !defined(IGNORE_PIN_PB30)
CHIP_PIN(PB30, 62)
#endif
#if !defined(IGNORE_PIN_PB31)
CHIP_PIN(PB31, 63)
#endif
