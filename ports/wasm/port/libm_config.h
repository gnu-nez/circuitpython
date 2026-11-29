// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// port/libm_config.h — what lib/libm's objects need from the port, forced in by the Makefile (-include, after the board's
// mpconfigboard.h): CIRCUITPY_FULL_BUILD as the board has it (port/full_build.h), and newlib's internal integer names that MicroPython's lib/libm uses (fdlibm.h, ef_sqrt.c:
// __int32_t, __uint32_t, __uint8_t).  newlib, the C library of the SAMD, RP2 and nRF ports' toolchains, defines them; wasi-libc
// doesn't.  Given to lib/libm's objects only, by the Makefile (-include), so nothing else sees these names.
#pragma once
#include <stdint.h>
#include "port/full_build.h"
typedef int32_t __int32_t;
typedef uint32_t __uint32_t;
typedef uint8_t __uint8_t;
