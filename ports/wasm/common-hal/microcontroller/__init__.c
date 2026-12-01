// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/microcontroller/__init__.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// microcontroller/__init__.c — MCU module for WASM port.

#include "supervisor/shared/safe_mode.h"
#include "shared-bindings/microcontroller/__init__.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "shared-bindings/microcontroller/Processor.h"
#include "common-hal/microcontroller/Pin.h"
#include "common-hal/microcontroller/Processor.h"
#include "py/runtime.h"
#include "py/mphal.h"

// common_hal_mcu_delay_us, disable/enable_interrupts: supervisor/port.c

// As the real ports (raspberrypi's): RunMode.SAFE_MODE puts PROGRAMMATIC in the saved word, which the next start finds
// (simulated safe mode, TODO S).  The bootloader's modes do nothing: no bootloader here.
void common_hal_mcu_on_next_reset(mcu_runmode_t runmode) {
    if (runmode == RUNMODE_SAFE_MODE) {
        safe_mode_on_next_reset(SAFE_MODE_PROGRAMMATIC);
    }
}

void wasm_mcu_reset_request(void);   // port/port_step.c

// The chip restarts (port/port_step.c): the program ends now, silently, and at the next
// frame the board starts again as after its RESET button: boot.py, then code.py.  (It used
// to run background tasks forever: the board just hung.)
void common_hal_mcu_reset(void) {
    wasm_mcu_reset_request();
    mp_raise_type(&mp_type_SystemExit);
}

// ---- Processor singleton ----

const mcu_processor_obj_t common_hal_mcu_processor_obj = {
    .base = { .type = &mcu_processor_type },
};

// ---- Pin table for the `microcontroller.pin` module ----
// Maps GPION names to pin objects. Board-level names (D0, A0, LED, etc.)
// are in board/__init__.c.

// Every pin in the chip's list (chips/<chip>/pins.h).  (The atmel-samd port
// also hides pins a board marks IGNORE_PIN_<name>, such as the CPX's USB pins
// PA24/PA25; here they're listed.)
static const mp_rom_map_elem_t mcu_pin_global_dict_table[] = {
    #define CHIP_PIN(name, n) { MP_ROM_QSTR(MP_QSTR_##name), MP_ROM_PTR(&pin_##name) },
    #include WASM_CHIP_PINS
    #undef CHIP_PIN
};
MP_DEFINE_CONST_DICT(mcu_pin_globals, mcu_pin_global_dict_table);

#if CIRCUITPY_NVM && CIRCUITPY_INTERNAL_NVM_SIZE > 0
// microcontroller.nvm: the sole nvm.ByteArray, as the other ports make it (its bytes: common-hal/nvm).
#include "common-hal/nvm/ByteArray.h"
#include "shared-bindings/nvm/ByteArray.h"
const nvm_bytearray_obj_t common_hal_mcu_nvm_obj = {
    .base = { .type = &nvm_bytearray_type },
    .start_address = NULL,
    .len = CIRCUITPY_INTERNAL_NVM_SIZE,
};
#endif

#if CIRCUITPY_WATCHDOG
// microcontroller.watchdog: the sole WatchDogTimer, as the other ports make it (its rules: common-hal/watchdog).
#include "common-hal/watchdog/WatchDogTimer.h"
#include "shared-bindings/watchdog/WatchDogTimer.h"
watchdog_watchdogtimer_obj_t common_hal_mcu_watchdogtimer_obj = {
    .base = { .type = &watchdog_watchdogtimer_type },
    .timeout = 0.0f,
    .mode = WATCHDOGMODE_NONE,
};
#endif
