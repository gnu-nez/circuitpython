// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/chassis/budget.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/budget.h — Frame budget tracking.
//
// The soft deadline (default 8ms): once it has passed, the VM pauses at
// its next check (port/vm_abort.c).  (A second, "firm" deadline was set
// and never looked at: gone.)
//
// Uses clock_gettime(CLOCK_MONOTONIC) for sub-ms precision.
// On WASM, this resolves to the WASI clock_time_get import
// which returns performance.now() from JS.
//
// Design refs:
//   design/behavior/06-runtime-environments.md  (frame budget model)
//   design/wasm-layer.md                        (wasm layer timing)

#ifndef PORT_BUDGET_H
#define PORT_BUDGET_H

#include <stdint.h>
#include <stdbool.h>

// Default deadlines
#define BUDGET_SOFT_US   8000   // 8ms — start wrapping up

// Start tracking a frame's budget.
// Call at the top of the frame function.
void budget_frame_start(void);

// Get elapsed microseconds since budget_frame_start()
uint32_t budget_elapsed_us(void);

// Check if we've passed the soft deadline
bool budget_soft_expired(void);

// Set this frame's deadline (0 = the default)
void budget_set_deadline(uint32_t soft_us);

#endif // PORT_BUDGET_H
