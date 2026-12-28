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
#include "py/nlr.h"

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
    #ifdef DEFAULT_SD_CARD_DETECT
    extern void wasm_card_watch(void);       // port/sim_card.c: an SD card put in or taken out (the automount)
    wasm_card_watch();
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
// port_malloc, port_free, port_realloc, port_malloc_zero, circuitpy_free_obj, mp_obj_port_malloc_helper and
// mp_obj_new_port_tuple: CircuitPython's own, supervisor/shared/port.c (TLSF over the board's pool, the memory
// model); this port gives the pool's bounds (port_heap_get_bottom, port_heap_get_top).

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
// file-change reload doesn't consult it yet.)  On at power-on, as main.c turns it on; off when the board starts in
// safe mode (port/port_step.c's safe_mode_start).
static bool _autoreload = true;
void autoreload_enable(void) { _autoreload = true; }
void autoreload_disable(void) { _autoreload = false; }
bool autoreload_is_enabled(void) { return _autoreload; }

// (supervisor.runtime.rgb_status_brightness: CircuitPython's own, supervisor/shared/status_leds.c's: the status LED.)

// supervisor.runtime.usb_connected (see the Makefile): the board is plugged in.
bool usb_connected(void) { return true; }
#endif

// reset_cpu (supervisor/port.h: it doesn't return): a chip reset, as microcontroller.reset()'s, begun at once,
// and the frame ended here, as a pause ends it (nlr_jump_abort, to port_frame's landing); the host resets the chip
// after this frame, before another runs.
// safe_mode.c's reset_into_safe_mode comes here, its reason in the saved word.
void reset_cpu(void) {
    extern void wasm_reset_cpu_now(void);
    wasm_reset_cpu_now();               // (the chip reset begun now: port_step.c)
    nlr_jump_abort();
}

// The BOOT button held at start-up (safe_mode.c's window): false, as the SAMD and nRF ports, which read none.
bool port_boot_button_pressed(void) {
    return false;
}
