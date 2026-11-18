// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "py/obj.h"
#include "shared-bindings/watchdog/WatchDogMode.h"
#include "shared-bindings/watchdog/WatchDogTimer.h"     // (its typedef: shared-bindings/microcontroller needs it here)

struct _watchdog_watchdogtimer_obj_t {
    mp_obj_base_t base;
    mp_float_t timeout;
    watchdog_watchdogmode_t mode;
};

// The port's side (common-hal/watchdog/WatchDogTimer.c): the background task's check, and a run's end.
void wasm_watchdog_tick(void);
void wasm_watchdog_after_run(bool crashed);
