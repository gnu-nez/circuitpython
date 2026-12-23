// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// watchdog (microcontroller.watchdog) for the simulator: each chip family's rules as its CircuitPython port
// has them (10.3.2 and 11.0.1), chosen by WASM_WDT_FAMILY (the Makefile, per chip):
//   1 RP2040 and RP2350 (ports/raspberrypi): RAISE not implemented; the timeout at most 8.
//   2 SAMD51 (atmel-samd): RAISE not implemented; at most 16.
//   3 ESP32-S2 (espressif): RAISE and RESET; at most UINT32_MAX / 1000.
//   4 nRF52840 (nordic): RAISE and RESET; RAISE's timeout at most 2^32 ticks at 31250 Hz, RESET's 2^32 ms;
//     once RESET, the timeout can't change and nothing undoes it.
// The deadline is the simulated clock's (port_get_raw_ticks, 1/1024 s), checked by the background task: on
// expiry RAISE schedules WatchDogTimeout into the running code (disarmed first, as Espressif's port does)
// and RESET resets the board, its reset reason WATCHDOG.

#include "py/runtime.h"
#include "py/mpstate.h"
#include "common-hal/watchdog/WatchDogTimer.h"
#include "shared-bindings/watchdog/__init__.h"
#include "shared-bindings/watchdog/WatchDogTimer.h"
#include "shared-bindings/microcontroller/__init__.h"
#include "supervisor/port.h"

#ifndef WASM_WDT_FAMILY
#define WASM_WDT_FAMILY (1)
#endif

static uint64_t _deadline;      // raw ticks
static bool _armed;

static void arm(watchdog_watchdogtimer_obj_t *self) {
    _deadline = port_get_raw_ticks(NULL) + (uint64_t)(self->timeout * 1024);
    _armed = true;
}

void common_hal_watchdog_feed(watchdog_watchdogtimer_obj_t *self) {
    if (self->mode != WATCHDOGMODE_NONE) {
        arm(self);
    }
}

void common_hal_watchdog_deinit(watchdog_watchdogtimer_obj_t *self) {
    #if WASM_WDT_FAMILY == 4
    if (self->mode == WATCHDOGMODE_RESET) {
        return;                 // (nordic: "RESET cannot be undone")
    }
    #endif
    _armed = false;
    self->mode = WATCHDOGMODE_NONE;
}

mp_float_t common_hal_watchdog_get_timeout(watchdog_watchdogtimer_obj_t *self) {
    return self->timeout;
}

void common_hal_watchdog_set_timeout(watchdog_watchdogtimer_obj_t *self, mp_float_t new_timeout) {
    #if WASM_WDT_FAMILY == 1
    mp_arg_validate_int_max((mp_int_t)new_timeout, 8, MP_QSTR_timeout);   // (truncated, as the real port's implicit conversion)
    #elif WASM_WDT_FAMILY == 2
    mp_arg_validate_int_max((mp_int_t)new_timeout, 16, MP_QSTR_timeout);   // (truncated, as the real port's implicit conversion)
    #elif WASM_WDT_FAMILY == 3
    if ((uint64_t)(new_timeout * 1000) > UINT32_MAX) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("%q must be <= %u"), MP_QSTR_timeout, UINT32_MAX / 1000);
    }
    #elif WASM_WDT_FAMILY == 4
    if (self->mode == WATCHDOGMODE_RAISE) {
        if ((uint64_t)(new_timeout * 31250ULL) > UINT32_MAX) {
            mp_raise_ValueError(MP_ERROR_TEXT("timeout duration exceeded the maximum supported value"));
        }
    } else if (self->mode == WATCHDOGMODE_RESET) {
        mp_raise_RuntimeError_varg(MP_ERROR_TEXT("%q cannot be changed once mode is set to %q"), MP_QSTR_timeout, MP_QSTR_RESET);
    }
    #endif
    self->timeout = new_timeout;
    if (self->mode != WATCHDOGMODE_NONE) {
        arm(self);              // (each port restarts its countdown with the new timeout)
    }
}

watchdog_watchdogmode_t common_hal_watchdog_get_mode(watchdog_watchdogtimer_obj_t *self) {
    return self->mode;
}

void common_hal_watchdog_set_mode(watchdog_watchdogtimer_obj_t *self, watchdog_watchdogmode_t new_mode) {
    if (self->mode == new_mode) {
        return;
    }
    #if WASM_WDT_FAMILY == 4
    if (self->mode == WATCHDOGMODE_RESET) {
        return;                 // (nordic: RESET cannot be undone)
    }
    #endif
    switch (new_mode) {
        case WATCHDOGMODE_NONE:
            common_hal_watchdog_deinit(self);
            return;
        case WATCHDOGMODE_RAISE:
            #if WASM_WDT_FAMILY == 1 || WASM_WDT_FAMILY == 2
            mp_raise_NotImplementedError(NULL);
            #elif WASM_WDT_FAMILY == 4
            if ((uint64_t)(self->timeout * 31250ULL) > UINT32_MAX) {
                mp_raise_ValueError(MP_ERROR_TEXT("timeout duration exceeded the maximum supported value"));
            }
            #endif
            break;
        case WATCHDOGMODE_RESET:
            #if WASM_WDT_FAMILY == 4
            if ((uint64_t)(self->timeout * 1000.0f) > UINT32_MAX) {
                mp_raise_ValueError(MP_ERROR_TEXT("timeout duration exceeded the maximum supported value"));
            }
            #endif
            break;
        default:
            return;
    }
    self->mode = new_mode;
    arm(self);
}

void common_hal_watchdog_enable(watchdog_watchdogtimer_obj_t *self) {
    if (self->mode != WATCHDOGMODE_NONE) {
        arm(self);
    }
}

// The background task (supervisor/port.c), every frame: has the deadline passed on the simulated clock?
void wasm_watchdog_tick(void) {
    if (!_armed || port_get_raw_ticks(NULL) < _deadline) {
        return;
    }
    _armed = false;
    watchdog_watchdogtimer_obj_t *self = &common_hal_mcu_watchdogtimer_obj;
    if (self->mode == WATCHDOGMODE_RAISE) {
        self->mode = WATCHDOGMODE_NONE;
        mp_obj_exception_clear_traceback(MP_OBJ_FROM_PTR(&mp_watchdog_timeout_exception));
        mp_sched_exception(MP_OBJ_FROM_PTR(&mp_watchdog_timeout_exception));
    } else if (self->mode == WATCHDOGMODE_RESET) {
        self->mode = WATCHDOGMODE_NONE;
        extern void wasm_watchdog_reset_request(void);
        wasm_watchdog_reset_request();
    }
}

// A run's end (port/port_step.c), as shared-module/watchdog's watchdog_reset() on a board: a RESET watchdog
// stays on after a program that crashed (an exception other than Ctrl-C or a reload: so the board resets, as
// a watchdog is there for); otherwise it goes.
void wasm_watchdog_after_run(bool crashed) {
    watchdog_watchdogtimer_obj_t *self = &common_hal_mcu_watchdogtimer_obj;
    if (self->mode == WATCHDOGMODE_RESET && crashed) {
        return;
    }
    _armed = false;
    self->mode = WATCHDOGMODE_NONE;     // (nordic's too: a soft reboot is the port's reset path)
}
