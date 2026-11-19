// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The SAMD51's clock registers for CircuitPython's own clock code (peripherals/samd/sam_d5x_e5x/clocks.c) and samd
// binding: static structures in place of the chip's (shims/samd), their ready and lock bits set so the boot code's
// waits end.  At start the port runs CircuitPython's own clock_init() with the board's arguments, and connects the
// peripheral clocks the SAMD port's supervisor connects at boot, so samd.clock reports the tree a board has.
#include <string.h>
#include "include/sam.h"
#include "samd/clocks.h"
Gclk wasm_samd_gclk;
Oscctrl wasm_samd_oscctrl;
Osc32kctrl wasm_samd_osc32kctrl;
Mclk wasm_samd_mclk;
SysTick_Type wasm_samd_systick;

// (The SAMD port's defaults (its mpconfigport.h), which the PyPortal and the Titano keep: no 32 kHz crystal, no XOSC.)
#ifndef BOARD_HAS_CRYSTAL
#define BOARD_HAS_CRYSTAL 0
#endif
#ifndef BOARD_XOSC_FREQ_HZ
#define BOARD_XOSC_FREQ_HZ 0
#endif
#ifndef BOARD_XOSC_IS_CRYSTAL
#define BOARD_XOSC_IS_CRYSTAL 0
#endif

void wasm_samd_clocks_init(void) {
    memset(&wasm_samd_gclk, 0, sizeof wasm_samd_gclk);
    memset(&wasm_samd_oscctrl, 0, sizeof wasm_samd_oscctrl);
    memset(&wasm_samd_osc32kctrl, 0, sizeof wasm_samd_osc32kctrl);
    memset(&wasm_samd_mclk, 0, sizeof wasm_samd_mclk);
    // (Ready, as the chip's would be by the time the boot code reads them: the DFLL running at reset, the DPLLs
    // and the 32 kHz crystal locked and ready.)
    wasm_samd_oscctrl.DFLLCTRLA.reg = OSCCTRL_DFLLCTRLA_ENABLE;
    *(uint32_t *)&wasm_samd_oscctrl.STATUS.reg = OSCCTRL_STATUS_DFLLRDY;     // (status registers are read-only to
                                                                              // software: the chip sets them, here the port)
    for (int i = 0; i < 2; i++) {
        *(uint32_t *)&wasm_samd_oscctrl.Dpll[i].DPLLSTATUS.reg = OSCCTRL_DPLLSTATUS_LOCK | OSCCTRL_DPLLSTATUS_CLKRDY;
    }
    *(uint32_t *)&wasm_samd_osc32kctrl.STATUS.reg = OSC32KCTRL_STATUS_XOSC32KRDY;
    // SysTick: the SAMD port never sets it up, and ARM leaves its reload value UNKNOWN at reset; it holds the largest
    // legal (24-bit) value, so CircuitPython's frequency getter (the CPU's / LOAD) divides by something: zero would trap
    // here, where a Cortex-M4 returns 0.
    wasm_samd_systick.LOAD = 0x00FFFFFF;
    clock_init(BOARD_HAS_CRYSTAL, BOARD_XOSC_FREQ_HZ, BOARD_XOSC_IS_CRYSTAL, DEFAULT_DFLL48M_FINE_CALIBRATION);
    // The peripheral clocks the SAMD port's supervisor connects at boot: USB to GCLK1 (supervisor/usb.c, SAMD51).
    connect_gclk_to_peripheral(1, USB_GCLK_ID);
}
