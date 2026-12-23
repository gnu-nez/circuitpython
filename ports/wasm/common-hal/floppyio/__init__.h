// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// floppyio's sample rate, the board's chip's (variants/browser/mpconfigvariant_modules.mk sets it from WASM_CHIP): SAMD
// 14666667, as ports/atmel-samd/common-hal/floppyio/__init__.h; RP2 24000000, as ports/raspberrypi's.
#pragma once
// (shared-module/floppyio calls common_hal_mcu_disable_interrupts and _enable_interrupts, declared here as the
// ports' headers make them visible to it)
#include "shared-bindings/microcontroller/__init__.h"
#ifndef FLOPPYIO_SAMPLERATE
#error "FLOPPYIO_SAMPLERATE comes from the build (the board's chip)"
#endif
