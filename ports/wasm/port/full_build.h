// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// port/full_build.h — CIRCUITPY_FULL_BUILD as CircuitPython's real boards have it: py/circuitpy_mpconfig.mk's default
// (CIRCUITPY_FULL_BUILD ?= 1), which none of the simulated boards' real mpconfigboard.mk changes (the CPX's SAMD21 port
// turns modules off one by one instead).  A board header may define it first.  One place for mpconfigport.h and for
// lib/libm's objects (port/libm_config.h), which don't include mpconfigport.h: lib/libm/ef_rem_pio2.c's medium-argument
// path is `#if CIRCUITPY_FULL_BUILD`, and it had seen the macro undefined, 0, on every board whose header doesn't
// define it (found 2026-11-29: a sin a ULP off on the CPX, the one board that defines it, was the right one).
#pragma once
#ifndef CIRCUITPY_FULL_BUILD
#define CIRCUITPY_FULL_BUILD (1)
#endif
