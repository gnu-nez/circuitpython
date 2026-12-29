// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/chassis/main.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/main.c — Port initialization and frame loop.
//
// This is the heart of the wasm layer.  It provides:
//   port_init()  — one-time initialization
//   port_frame() — per-frame entry point with abort-resume landing
//
// The frame loop orchestrates each frame:
//   1. Start budget clock
//   2. Step HAL (scan dirty flags, latch inputs)
//   3. Run lifecycle state machine (port_step)
//   4. If VM is active and aborts (budget or WFE), land here
//   5. Update state for JS, return result code
//
// On real boards, the equivalent is the main() while(1) loop that
// calls supervisor_run().  For us, each iteration of that loop is
// one call to port_frame() — JS drives the loop via rAF/setTimeout.
//
// Design refs:
//   design/wasm-layer.md                        (wasm layer, frame model)
//   design/behavior/04-script-execution.md      (lifecycle phases)
//   design/behavior/06-runtime-environments.md  (frame budget, abort-resume)
//   design/behavior/08-acceptance-criteria.md   (idle until user action)

#include <stdint.h>
#include <string.h>

#include "py/runtime.h"
#include "py/mphal.h"
#include "port/port_memory.h"
#include "port/memfs_imports.h"
#include "port/ffi_imports.h"
#include "port/hal.h"
#include "port/serial.h"
#include "port/budget.h"
#include "port/port_step.h"
#include "port/constants.h"
#include "supervisor/background_callback.h"

// ── port_init ──
//
// One-time initialization.  Called once after WASM instantiation.
// Sets up port memory, registers MEMFS regions, initializes HAL.
//
// On real boards, this is port_init() in supervisor/port.c, called
// from main.c before mp_init().  We do the same: set up the hardware
// substrate before the VM exists.

void port_init(void) {
    #if CIRCUITPY_SAMD
    extern void wasm_samd_clocks_init(void);    // (port/samd_clocks.c: CircuitPython's own clock_init(), as a SAMD51 boots)
    wasm_samd_clocks_init();
    #endif
    // Zero all port memory
    memset(&port_mem, 0, sizeof(port_mem));

    // Register MEMFS regions (makes port_mem visible to JS)
    port_memory_register();

    // Initialize HAL (zero GPIO/analog, clear dirty, init categories)
    hal_init();

    // Enter PHASE_INIT — the first chassis_frame() call will run
    // step_init() which calls do_start_mp() (mp_init, GC, VFS, etc.)
    // and then transitions to PHASE_IDLE.
    port_mem.state.phase = PHASE_INIT;
    port_mem.state.flags = PF_INITIALIZED;
}

// ── port_frame ──
//
// Per-frame entry point.  JS calls this from rAF or setTimeout.
//
// Arguments:
//   now_us    — current timestamp in microseconds (from performance.now())
//   budget_us — frame budget in microseconds (0 = use default)
//
// Returns the packed frame result (below).
//
// The abort-resume landing: when the VM is active and triggers
// mp_sched_vm_abort() (from budget check, WFE, or port_idle_until_interrupt),
// nlr_jump_abort fires and lands at the nlr_set_abort point below.
// The C stack is destroyed, but code_state is on pystack (in port_mem),
// so resume is safe on the next frame.
//
// When MICROPY_ENABLE_VM_ABORT is set, nlr_set_abort wraps port_step()
// so abort-resume lands back here with RC_YIELD.

void port_gc_safe_point(void);       // gccollect.c

// Frames are asked for until this time (mp_hal_ticks_ms) even with the board idle: after a
// program's end, for the displays to draw the terminal they were put back to (port/port_step.c).
uint32_t wasm_frames_wanted_until_ms;

// The frame's result codes, packed as port | sup << 8 | vm << 16 (port_frame's phase 5).
// Port layer result codes (bits 0-7):
#define WASM_PORT_QUIET         0
// (1 was "events", from the event ring: gone)
#define WASM_PORT_BG_PENDING    2
#define WASM_PORT_HW_CHANGED    3
// Supervisor layer (bits 8-15):
#define WASM_SUP_IDLE           0
#define WASM_SUP_SCHEDULED      1
#define WASM_SUP_CTX_DONE       2
#define WASM_SUP_ALL_SLEEPING   3
// VM layer (bits 16-23):
#define WASM_VM_NOT_RUN         0
#define WASM_VM_YIELDED         1
#define WASM_VM_SLEEPING        2
#define WASM_VM_COMPLETED       3
#define WASM_VM_EXCEPTION       4
#define WASM_VM_STOPPED         5   // an error that nothing handled stopped the board (stop_board)

// ── An error that nothing handles ──
//
// An exception that reaches the frame's landing (port_frame's nlr_push, where the VM's pauses
// land with NULL, nlr_jump_abort) was raised outside the handlers of the program (the VM's own)
// and of the port's steps.  A board has nothing to catch it either: nlr_jump_fail, and a restart
// into safe mode ("NLR jump failed", supervisor/shared/safe_mode.c).  A program gets here when
// printing its own traceback raises: an exception whose argument's __repr__ raises
// (CircuitPython prints an uncaught exception unprotected, shared/runtime/pyexec.c, and so does
// port_step.c).  The landing took it for a pause, and the next frame ran the same step again: a
// finished program's bytecode (a bogus "TypeError: exceptions must derive from BaseException"),
// a finished REPL statement, a prompt that mixed up what was typed next (review finding R35).
// The port's steps were left part-done, so the board stops for good, as one whose frame traps
// does (js/board.mjs, review finding R40): the exception is printed, the frames say "stopped",
// no step runs again and nothing changes the phase (port_step.c); the host starts it afresh.
static bool board_stopped;

bool wasm_board_stopped(void) {
    return board_stopped;
}

#if MICROPY_ENABLE_VM_ABORT
static void stop_board(mp_obj_t exc) {
    board_stopped = true;
    port_mem.state.phase = PHASE_SAFE_MODE;
    port_mem.state.sub_phase = 0;
    // Printing it can run Python (an argument's __repr__): no pause may land here meanwhile.
    nlr_set_abort(NULL);
    mp_printf(&mp_plat_print, "\n[sim] An error that nothing handles (on a board: a restart into safe mode, \"NLR jump failed\"):\n");
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_obj_print_exception(&mp_plat_print, exc);
        nlr_pop();
    } else {
        mp_printf(&mp_plat_print, "\n%s (printing it raised another error)\n", mp_obj_get_type_str(exc));
    }
}
#endif

uint32_t port_frame(uint32_t now_us, uint32_t budget_us) {
    port_state_t *st = port_state();

    // Stopped by an error that nothing handled (stop_board): no step runs again; what it printed
    // still goes out.
    if (board_stopped) {
        st->now_us = now_us;
        st->frame_count++;
        serial_tx_flush_pending();
        st->status = WASM_VM_STOPPED << 16;
        ffi_request_frame(serial_tx_pending() ? 0 : 0xFFFFFFFF);
        return st->status;
    }

    // Record frame metadata
    st->now_us = now_us;
    st->budget_us = budget_us;
    st->frame_count++;
    st->flags &= ~PF_HAL_DIRTY;

    // Start budget clock.  The deadline is 8 ms; a host may ask for less
    // (budget_us below 8 ms: the board speed setting, which runs the VM
    // for a share of each frame so a program runs about as fast as on the
    // real chip).  0 or more is the default.
    budget_set_deadline(budget_us > 0 && budget_us < BUDGET_SOFT_US ? budget_us : 0);
    budget_frame_start();

    // A safe point for the garbage collector (gccollect.c): the VM has
    // unwound to JavaScript, so no C code holds objects in its locals.
    port_gc_safe_point();

    // Phase 0: JS drained the TX ring since the last frame; refill it
    // from the spill buffer first so output stays in order.
    serial_tx_flush_pending();

    // Phase 2: HAL step — scan dirty flags, latch inputs
    hal_step();

    // Phase 3: Lifecycle state machine
    // nlr_set_abort is the abort-resume landing point.  When the VM
    // triggers mp_sched_vm_abort() (from budget check, WFE, or
    // port_idle_until_interrupt), nlr_jump_abort fires and lands here.
    // The C stack is destroyed, but code_state is on pystack (in
    // port_mem), so resume is safe on the next frame.
    uint32_t rc;
    #if MICROPY_ENABLE_VM_ABORT
    // Set the abort landing point.  nlr_jump_abort() (triggered by
    // mp_sched_vm_abort in vm_abort.c) will jump to nlr_top, which
    // nlr_push sets.  nlr_set_abort just records which buf to use.
    nlr_buf_t nlr_abort_buf;
    nlr_set_abort(&nlr_abort_buf);
    if (nlr_push(&nlr_abort_buf) == 0) {
        #if WASM_DEBUGGER
        extern bool wasm_dbg_stopped;
        rc = wasm_dbg_stopped ? RC_YIELD : port_step();    // stopped in the debugger: the VM waits
        #else
        rc = port_step();
        #endif
        nlr_pop();
    } else if (nlr_abort_buf.ret_val == NULL) {
        // Landed here via nlr_jump_abort (budget, WFE, or idle): a pause
        extern void wasm_vm_abort_landed(void);
        wasm_vm_abort_landed();
        rc = RC_YIELD;
    } else {
        // An exception that nothing handled (stop_board, above)
        stop_board(MP_OBJ_FROM_PTR(nlr_abort_buf.ret_val));
        rc = RC_ERROR;
    }
    #else
    rc = port_step();
    #endif

    // Phase 4: Background tasks (displayio refresh, tick callbacks); none once stopped
    if (!board_stopped) {
        wasm_background_run_all();
    }

    // Phase 4b: Update cursor info for JS-side rendering (the generic
    // board's display, wasm_framebuffer.c).
    // Must run after displayio refresh (Phase 4) so cursor position
    // reflects any terminal scrolling that just happened.
    #if WASM_GENERIC_DISPLAY
    extern void wasm_cursor_info_update(void);
    wasm_cursor_info_update();
    #endif

    // Phase 5: Compute packed frame result.
    //
    // Matches ports/wasm convention: result = (port | sup<<8 | vm<<16).
    // JS unpacks this to make scheduling and optimization decisions:
    //   - Skip display.paint() when port layer reports no HW changes
    //   - Skip renderBoardState() when port is quiet
    //   - Throttle frames when VM is sleeping
    //   - Detect code completion (CTX_DONE) for UI transitions
    //
    // (The result codes are above port_frame.)

    st->elapsed_us = budget_elapsed_us();

    // Port result
    uint8_t port_result = WASM_PORT_QUIET;
    if (st->flags & PF_HAL_DIRTY)        port_result = WASM_PORT_HW_CHANGED;
    if (background_callback_pending())   port_result = WASM_PORT_BG_PENDING;

    // Supervisor result
    uint8_t sup_result = WASM_SUP_IDLE;
    if (st->phase == PHASE_CODE) {
        sup_result = (rc == RC_DONE && st->phase == PHASE_IDLE)
            ? WASM_SUP_CTX_DONE
            : WASM_SUP_SCHEDULED;
    } else if (st->phase == PHASE_REPL) {
        sup_result = WASM_SUP_SCHEDULED;
    }

    // VM result
    uint8_t vm_result = WASM_VM_NOT_RUN;
    if (st->phase == PHASE_CODE || st->phase == PHASE_REPL) {
        if (rc == RC_YIELD) {
            // Abort landed — check why
            if (port_mem.vm_abort_reason == VM_ABORT_WFE) {
                vm_result = WASM_VM_SLEEPING;
            } else {
                vm_result = WASM_VM_YIELDED;  // budget expired
            }
        } else if (rc == RC_DONE) {
            vm_result = WASM_VM_COMPLETED;
        } else if (rc == RC_ERROR) {
            vm_result = WASM_VM_EXCEPTION;
        }
    }
    if (board_stopped) {
        vm_result = WASM_VM_STOPPED;
    }
    // After step_code completes, phase transitions to IDLE —
    // detect this as CTX_DONE for JS.
    if (sup_result == WASM_SUP_SCHEDULED && st->phase == PHASE_IDLE) {
        sup_result = WASM_SUP_CTX_DONE;
    }

    uint32_t result = port_result | (sup_result << 8) | (vm_result << 16);
    st->status = result;

    // Schedule next frame.  The design is a steady 60fps loop:
    // C takes what it needs (up to 8ms soft), JS fills the rest
    // of the ~16ms frame.  Always request ASAP (hint=0) unless
    // fully idle — JS maintains the 60fps cadence via rAF.
    // Keep frames coming while spilled serial output is still waiting.
    serial_tx_flush_pending();
    extern bool wasm_epaper_wants_frames(void);     // port/port_step.c
    extern bool wasm_workflow_wants_frames(void);   // port/port_step.c
    bool frames_wanted = (int32_t)(wasm_frames_wanted_until_ms - (uint32_t)mp_hal_ticks_ms()) > 0
        || wasm_epaper_wants_frames() || wasm_workflow_wants_frames();
    ffi_request_frame(((st->phase == PHASE_IDLE && !frames_wanted) || board_stopped) && !serial_tx_pending() ? 0xFFFFFFFF : 0);

    return result;
}
