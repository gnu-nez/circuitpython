// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Protomatter's architecture layer for the simulator, force-included into lib/protomatter/src/core.c only (it
// defines functions, as each chip's layer in arch/ does): Protomatter's real core runs (its checks, its errors, its
// bitplanes) over port registers that go nowhere and a timer that never fires, so nothing is bit-banged; the
// HUB75 panel part reads the RGB565 framebuffer instead (common-hal/rgbmatrix).  A pin's port is its number / 32, as
// on the chips, so a set spanning ports is Protomatter's own PROTOMATTER_ERR_PINS where it would be on a board.
#pragma once
// No chip's own layer here (arch/arch.h includes each, under its chip's macros): a board's build may define them for
// other code (samd's entry defines SAM_D5X_E5X for CircuitPython's SAMD51 clock code), so they're undefined in this
// file only; this header is read first, after the command line's -D's.  (The QSTR step's preprocessing, which doesn't
// get this header, doesn't see core.c at all: SRC_C_NO_QSTR.)
#undef SAM_D5X_E5X
#undef __SAMD51__
#undef _SAMD21_
#undef SAMD21
#undef NRF52_SERIES
#undef ESP32
#undef CONFIG_IDF_TARGET_ESP32
#undef CONFIG_IDF_TARGET_ESP32S2
#undef CONFIG_IDF_TARGET_ESP32S3
#undef CONFIG_IDF_TARGET_ESP32C3
#undef CONFIG_IDF_TARGET_ESP32C6
#undef ARDUINO_ARCH_RP2040
#undef PICO_BOARD
#undef __RP2040__
#undef __RP2350__
#include <stddef.h>
#include <stdint.h>
#include "core.h"

static volatile uint32_t _PM_wasm_ports[4][3];       // (per port: out, set, clear)
#define _PM_byteOffset(pin) (((pin) & 31) / 8)
#define _PM_wordOffset(pin) (((pin) & 31) / 16)
#define _PM_portBitMask(pin) (1UL << ((pin) & 31))
#define _PM_portOutRegister(pin) ((void *)&_PM_wasm_ports[((pin) >> 5) & 3][0])
#define _PM_portSetRegister(pin) (&_PM_wasm_ports[((pin) >> 5) & 3][1])
#define _PM_portClearRegister(pin) (&_PM_wasm_ports[((pin) >> 5) & 3][2])
#define _PM_pinOutput(pin) ((void)(pin))
#define _PM_pinInput(pin) ((void)(pin))
#define _PM_pinLow(pin) ((void)(pin))
#define _PM_pinHigh(pin) ((void)(pin))
#define _PM_timerFreq 1000000

Protomatter_core *_PM_protoPtr = NULL;                // (as the shared module declares it)
// The timer's start and stop tell the panel whether it's showing (common-hal/rgbmatrix): _PM_begin and _PM_resume
// start it, _PM_stop (rgbmatrix's paused, deinit) stops it and blanks the panel (output enable high), as on a board.
void wasm_rgbmatrix_running(int on);
void _PM_timerInit(Protomatter_core *core) {
    (void)core;
}
void _PM_timerStart(Protomatter_core *core, uint32_t period) {
    (void)core;
    (void)period;
    wasm_rgbmatrix_running(1);
}
uint32_t _PM_timerGetCount(Protomatter_core *core) {
    (void)core;
    return 0;
}
uint32_t _PM_timerStop(Protomatter_core *core) {
    (void)core;
    wasm_rgbmatrix_running(0);
    return 0;
}
