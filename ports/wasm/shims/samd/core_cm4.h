// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for ARM's CMSIS core_cm4.h, which the SAMD51's device header (asf4: samd51j20a.h)
// includes: only what CircuitPython's own SAMD51 clock code uses (SysTick's CTRL and LOAD) and the qualifiers the
// device header's types use.  ARM's own is compiler-specific (and for a Cortex-M4, not WebAssembly).
#pragma once
#include <stdint.h>
#ifndef __I
#define __I volatile const
#endif
#ifndef __O
#define __O volatile
#endif
#ifndef __IO
#define __IO volatile
#endif
#define __IM volatile const
#define __OM volatile
#define __IOM volatile
typedef struct { __IOM uint32_t CTRL; __IOM uint32_t LOAD; __IOM uint32_t VAL; __IM uint32_t CALIB; } SysTick_Type;
#define SysTick_CTRL_ENABLE_Pos 0U
#define SysTick_CTRL_ENABLE_Msk (1UL << SysTick_CTRL_ENABLE_Pos)
extern SysTick_Type wasm_samd_systick;
#define SysTick (&wasm_samd_systick)
