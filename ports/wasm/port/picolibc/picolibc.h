// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// port/picolibc/picolibc.h — the configuration header picolibc's meson build generates (configure_file with no
// template: a true setting #define'd, a false one #undef'd), for compiling its maths library for the MagTag (D39) as
// Espressif's toolchain build of picolibc 1.8.8 does (espressif/crosstool-NG esp-15.2.0_20251204, 340-picolibc.sh:
// no maths options, so picolibc's defaults).  Only what its maths sources read:
//   _IEEE_LIBM: want-math-errno defaults to false, so meson sets _IEEE_LIBM (IEEE results, errno untouched) and
//     leaves _WANT_MATH_ERRNO undefined.
//   __OBSOLETE_MATH, _FLOAT, _DOUBLE: 'auto' by default, which meson leaves undefined ("undef auto"), so
//     machine/ieeefp.h decides; it has no Xtensa (nor WebAssembly) maths case, so its default, the traditional
//     fdlibm-derived code.  Left undefined here so the same header makes the same choice.
// (Byte order: ieeefp.h takes it from __XTENSA_EL__ on the board.  Here the Makefile gives __FLOAT_WORD_ORDER__, as gcc
// predefines it and clang doesn't, so ieeefp.h's own fallback finds it: not __IEEE_LITTLE_ENDIAN, whose being defined
// skips the whole of ieeefp.h, __OBSOLETE_MATH's defaults with it, so the newer code for sinf, cosf, expf, logf and
// powf: found 2026-11-29, those five differing from the board's.)
#pragma once
#define _IEEE_LIBM 1
