// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/tick.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// supervisor/tick.c — Port-local tick system for WASM.
//
// Two-level tick design matching upstream supervisor/shared/tick.c:
//
//   supervisor_tick() — LIGHTWEIGHT, called at ~1ms from port_background_task
//     Checks dirty flags, kicks lightweight module ticks, SCHEDULES
//     heavyweight work as a background callback.  Must be cheap.
//
//   supervisor_background_tick() — HEAVYWEIGHT, runs from callback queue
//     Queued by supervisor_tick(), executes when background_callback_
//     run_all() drains.  This is where displayio_background() runs.
//
// Design refs:
//   design/wasm-layer.md                    (Option A, timing primitives)
//   design/behavior/06-runtime-environments.md  (frame budget)

#if CIRCUITPY_KEYPAD
#include "shared-module/keypad/__init__.h"
#endif
#include "supervisor/shared/tick.h"
#include "supervisor/background_callback.h"
#include "supervisor/port.h"

#include "mpthreadport.h"

#if CIRCUITPY_DISPLAYIO
#include "shared-module/displayio/__init__.h"
#endif
#if CIRCUITPY_AIRLIFT && CIRCUITPY_SOCKETPOOL && CIRCUITPY_WEB_WORKFLOW
#include "shared-module/_airlift/socketpool.h"
#endif
#if CIRCUITPY_WEB_WORKFLOW
#include "supervisor/shared/web_workflow/display_stream.h"
#endif

// ── Tick state ──

static background_callback_t tick_callback;
static volatile size_t tick_enable_count = 0;

// ── supervisor_background_tick — HEAVYWEIGHT ──

static void supervisor_background_tick(void *unused) {
    (void)unused;

    #if CIRCUITPY_DISPLAYIO
    displayio_background();
    #endif
}

// ── supervisor_tick — LIGHTWEIGHT ──

void supervisor_tick(void) {
    // Lightweight module ticks go here; heavyweight work is a callback.
    #if CIRCUITPY_KEYPAD
    #if CIRCUITPY_KEYPAD
    keypad_tick();      // schedules key scans at each scanner's interval
    #endif
    #endif
    #if CIRCUITPY_AIRLIFT && CIRCUITPY_SOCKETPOOL && CIRCUITPY_WEB_WORKFLOW
    // supervisor/shared/tick.c's AirLift tick: it counts milliseconds down to the web workflow's next pass over the
    // ESP32, so it's given each one that went by since the last tick (up to a frame's worth at a time).
    {
        static uint64_t airlift_ms;
        uint64_t now = supervisor_ticks_ms64();
        uint64_t n = now > airlift_ms ? now - airlift_ms : 0;
        airlift_ms = now;
        for (uint64_t i = 0; i < MIN(n, (uint64_t)50); i++) {
            airlift_socketpool_tick();
        }
    }
    #endif
    #if CIRCUITPY_WEB_WORKFLOW && !CIRCUITPY_AIRLIFT
    // The web workflow's sockets on the Wi-Fi radio (port/socketpool_sim.c): its background pass while one is open.
    extern void wasm_socketpool_sim_tick(void);
    wasm_socketpool_sim_tick();
    #endif
    #if CIRCUITPY_WEB_WORKFLOW
    display_stream_tick();
    #endif
    background_callback_add(&tick_callback, supervisor_background_tick, NULL);
}

// ── Timing — derive from port_get_raw_ticks ──

uint64_t supervisor_ticks_ms64(void) {
    uint64_t result = port_get_raw_ticks(NULL);
    result = result * 1000 / 1024;
    return result;
}

// (supervisor.ticks_ms() is shared-bindings/supervisor's, built in every variant.)

// ── Tick enable/disable ──

void supervisor_enable_tick(void) {
    mp_thread_begin_atomic_section();
    if (tick_enable_count == 0) {
        port_enable_tick();
    }
    tick_enable_count++;
    mp_thread_end_atomic_section();
}

void supervisor_disable_tick(void) {
    mp_thread_begin_atomic_section();
    if (tick_enable_count > 0) {
        tick_enable_count--;
    }
    if (tick_enable_count == 0) {
        port_disable_tick();
    }
    mp_thread_end_atomic_section();
}

// (mp_hal_delay_ms, which supervisor/shared/tick.c has on other ports, is
// in port/vm_abort.c.)

// (The 32-bit view, as CircuitPython's supervisor/shared/tick.c gives it: usb.core's timeouts use it.)
uint32_t supervisor_ticks_ms32(void) {
    return (uint32_t)supervisor_ticks_ms64();
}
