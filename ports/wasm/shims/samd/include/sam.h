// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for asf4's include/sam.h, for CircuitPython's own SAMD51 clock code and samd binding
// (ports/atmel-samd/peripherals/samd/sam_d5x_e5x/clocks.c, bindings/samd): the SAMD51J20A's own device header (its
// register types, instance IDs and constants), with the clock peripherals it touches as static registers in the
// simulator (port/samd_clocks.c) instead of the chip's addresses.
#pragma once
#ifndef __SAMD51J20A__
#define __SAMD51J20A__
#endif
#include "samd51j20a.h"
#undef GCLK
#undef OSCCTRL
#undef OSC32KCTRL
#undef MCLK
extern Gclk wasm_samd_gclk;
extern Oscctrl wasm_samd_oscctrl;
extern Osc32kctrl wasm_samd_osc32kctrl;
extern Mclk wasm_samd_mclk;
#define GCLK (&wasm_samd_gclk)
#define OSCCTRL (&wasm_samd_oscctrl)
#define OSC32KCTRL (&wasm_samd_osc32kctrl)
#define MCLK (&wasm_samd_mclk)
