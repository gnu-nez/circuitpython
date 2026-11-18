// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/port.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// supervisor/port.c — supervisor/port.h contract implementation.
//
// Implements the functions that the CircuitPython supervisor expects
// every port to provide.  On real boards, these manage hardware
// peripherals, power, and memory.  On WASM, they manage port_mem
// and the abort-resume substrate.
//
// port_get_raw_ticks is in port/wasi_mphal.c (the WASI clock).  Only the
// contract functions something in these builds calls are here: the
// others (the idle and wake-up calls of CircuitPython's main loop and
// delay loop, the heap's and the stack's bounds, the tick's background
// hooks) have no caller, since the port has its own frame loop
// (port/main.c), mp_hal_delay_ms (port/vm_abort.c) and collector
// (gccollect.c).
//
// Design refs:
//   design/wasm-layer.md                    (wasm layer, supervisor contract)
//   design/behavior/01-hardware-init.md     (port_init, reset)
//   design/behavior/05-vm-lifecycle.md      (GC heap, pystack)

#include "py/objtuple.h"
#include <time.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdbool.h>

#include "py/runtime.h"
#include "py/gc.h"
#include "py/mphal.h"

#include "mpthreadport.h"
#include "port/port_memory.h"
#include "supervisor/port.h"

#if CIRCUITPY_DISPLAYIO
#include "shared-module/displayio/__init__.h"
#endif
#if CIRCUITPY_MICROCONTROLLER
#include "shared-bindings/microcontroller/Pin.h"
#endif
#if CIRCUITPY_BOARD_I2C || CIRCUITPY_BOARD_SPI || CIRCUITPY_BOARD_UART
#include "shared-module/board/__init__.h"
#endif

// ── supervisor_tick — called from port_background_task ──

extern void supervisor_tick(void);

// ── port_background_task ──
// Time-gates supervisor_tick() to ~1ms (one raw tick = 1/1024s).
// On upstream, supervisor_tick() is called from a 1ms SysTick ISR.
// We have no ISR, so this runs at every background_callback_run_all()
// and uses the clock to throttle.

static uint64_t _last_tick_ticks = 0;

void port_background_task(void) {
    extern void wasm_fat_watch_remount(void);   // port/fat_drive.c: storage.remount() outside boot.py
    wasm_fat_watch_remount();
    #if CIRCUITPY_ANALOGBUFIO
    extern void wasm_analogbufio_background(void);  // common-hal/analogbufio: a looping BufferedIn's samples
    wasm_analogbufio_background();
    #endif
    #if WASM_AUDIO_C
    extern void wasm_audio_background(void);  // port/audio_stream.c: CircuitPython's own audio outputs refilled
    wasm_audio_background();
    #endif
    #if CIRCUITPY_WATCHDOG
    extern void wasm_watchdog_tick(void);   // common-hal/watchdog: a deadline passed on the simulated clock
    wasm_watchdog_tick();
    #endif
    uint64_t now = port_get_raw_ticks(NULL);
    if (now != _last_tick_ticks) {
        _last_tick_ticks = now;
        supervisor_tick();
    }
}

// ── Tick control ──
// On real boards, port_enable_tick starts a hardware timer.
// On WASM, ticks are software-driven from port_background_task.
// These are no-ops — the tick fires whenever background tasks run.
// TODO: Could set a flag that JS uses to adjust frame scheduling.

void port_enable_tick(void) {}
void port_disable_tick(void) {}

// ── Memory allocation ──
// Port-level malloc for non-GC allocations (e.g., display buffers).

// The rest of supervisor/shared/port.c's allocation helpers (this port
// doesn't use that file).  keypad allocates its scanners with these when
// they must outlive the VM heap.
void *port_malloc_zero(size_t size, bool dma_capable) {
    void *ptr = port_malloc(size, dma_capable);
    if (ptr) {
        memset(ptr, 0, size);
    }
    return ptr;
}

MP_NOINLINE void *mp_obj_port_malloc_helper(size_t num_bytes, const mp_obj_type_t *type) {
    mp_obj_base_t *base = (mp_obj_base_t *)port_malloc_zero(num_bytes, false);
    base->type = type;
    return base;
}

// Free an object that came from either the GC heap or port_malloc()
// (same contract as supervisor/shared/port.c, which this port doesn't use).
// Display buses such as fourwire call this when they are released.
void circuitpy_free_obj(mp_obj_t obj) {
    if (obj == mp_const_none) {
        return;
    }
    void *ptr = MP_OBJ_TO_PTR(obj);
    if (gc_alloc_possible() && gc_ptr_on_heap(ptr)) {
        gc_free(ptr);
    } else {
        port_free(ptr);
    }
}

void *port_malloc(size_t size, bool dma_capable) {
    (void)dma_capable;  // No DMA on WASM
    return malloc(size);
}

void port_free(void *ptr) {
    free(ptr);
}

// (bitmapfilter uses it: supervisor/port_heap.h's third call, here as the other two, the C library's.)
void *port_realloc(void *ptr, size_t size, bool dma_capable) {
    (void)dma_capable;
    return realloc(ptr, size);
}

// A tuple on the port heap, not the VM's (supervisor/shared/port.c's, which the port doesn't build: its port heap
// is the C library's, above; mp_obj_port_malloc_helper is the port's own, below).  keypad_demux keeps its pins'
// tuple so.
mp_obj_t mp_obj_new_port_tuple(size_t n, const mp_obj_t *items) {
    if (n == 0) {
        return mp_const_empty_tuple;
    }
    mp_obj_tuple_t *o = mp_obj_port_malloc_var(mp_obj_tuple_t, items, mp_obj_t, n, &mp_type_tuple);
    o->len = n;
    if (items) {
        for (size_t i = 0; i < n; i++) {
            o->items[i] = items[i];
        }
    }
    return MP_OBJ_FROM_PTR(o);
}

// (The GC heap starts in port_mem and grows with new areas when it's full
// between safe points: gccollect.c.)

// ── Interrupt control ──
// On real boards, these mask/unmask hardware interrupts.  Here there are
// none (mpthreadport.c).

void common_hal_mcu_disable_interrupts(void) {
    mp_thread_begin_atomic_section();
}

void common_hal_mcu_enable_interrupts(void) {
    mp_thread_end_atomic_section();
}

void common_hal_mcu_delay_us(uint32_t us) {
    struct timespec ts = {
        .tv_sec = us / 1000000,
        .tv_nsec = (us % 1000000) * 1000
    };
    nanosleep(&ts, NULL);
}

// ── For the supervisor module (shared-bindings/supervisor) ──
// These live in main.c and supervisor/shared/reload.c on other ports, which
// this port doesn't build.

#if CIRCUITPY_SUPERVISOR
#include "shared-bindings/supervisor/__init__.h"
#include "shared-bindings/supervisor/Runtime.h"
#include "supervisor/shared/reload.h"

// next_code_configuration and prev_traceback_string are already defined in
// the port's supervisor (set_next_code_file() is kept, not yet acted on).

// supervisor.reload(), as supervisor/shared/reload.c does it: a ReloadException
// is raised in the running code; port/port_step.c restarts code.py on it.
void reload_initiate(supervisor_run_reason_t run_reason) {
    supervisor_set_run_reason(run_reason);
    MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_FROM_PTR(&MP_STATE_VM(mp_reload_exception));
    #if MICROPY_ENABLE_SCHEDULER
    if (MP_STATE_VM(sched_state) == MP_SCHED_IDLE) {
        MP_STATE_VM(sched_state) = MP_SCHED_PENDING;
    }
    #endif
}

// supervisor.runtime.autoreload: kept as a setting.  (The browser host's own
// file-change reload doesn't consult it yet.)
static bool _autoreload = true;
void autoreload_enable(void) { _autoreload = true; }
void autoreload_disable(void) { _autoreload = false; }
bool autoreload_is_enabled(void) { return _autoreload; }

// supervisor.runtime.rgb_status_brightness: kept; there's no status LED.
static uint8_t _status_brightness = 255;
uint8_t get_status_brightness(void) { return _status_brightness; }
void set_status_brightness(uint8_t level) { _status_brightness = level; }

// supervisor.runtime.usb_connected (see the Makefile): the board is plugged in.
bool usb_connected(void) { return true; }
#endif
