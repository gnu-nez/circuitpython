// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once

#include <stdint.h>

// Let a JS host set the clock (seconds since 1970, local time as the board
// keeps it).  Exported as wasm_rtc_set_unix.
void wasm_rtc_set_unix(uint32_t seconds);
