// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/chassis/vm_abort.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/vm_abort.c — VM abort-resume protocol.
//
// Implements the functions that halt the VM and return control to JS:
//
//   wasm_vm_hook_loop()        — budget check at every backwards branch
//   wasm_wfe()                 — MICROPY_INTERNAL_WFE: asyncio/event idle
//   mp_hal_delay_ms()          — time.sleep(), paused at the call
//
// All three trigger mp_sched_vm_abort() which fires nlr_jump_abort() at
// the next mp_handle_pending() call.  The abort lands at the nlr_set_abort
// point in the frame function.
//
// By the time mp_sched_vm_abort() is called, MICROPY_VM_HOOK_LOOP has
// already saved ip/sp to code_state (see mpconfigport.h).  The C stack
// is destroyed by nlr_jump_abort, but code_state is on pystack (in
// port_mem), so resume is safe.
//
// Design refs:
//   design/wasm-layer.md                    (Option A: adopt upstream supervisor)
//   design/behavior/04-script-execution.md  (VM execution model)
//   design/behavior/06-runtime-environments.md  (frame budget)

#include <string.h>
#include <stdint.h>
#include "py/mpconfig.h"
#include "py/runtime.h"
#include "py/mphal.h"
#include "port/port_memory.h"
#include "port/budget.h"
#include "port/serial.h"
#include "py/bc.h"
#include "py/objfun.h"
#include "py/objmodule.h"
#include "supervisor/background_callback.h"

// ── Where it is safe to pause ──
//
// The C stack does not survive an abort, so the VM may only be paused
// while every active Python frame is part of one *stackless chain* that
// starts at the top-level code of code.py (top_cs).  Python→Python calls
// of ordinary functions extend that chain (MICROPY_STACKLESS); anything
// that runs Python *from C* — generators, sorted(key=...), property
// getters, class constructors, asyncio task steps, imports — starts a new
// chain whose root is not top_cs.  Pausing there would throw away the C
// caller, so inside such frames we keep running instead:
//   - budget overruns are ignored until control is back on the main chain,
//   - time.sleep() blocks (busy-waits) for the requested time.
//
// Resume always re-enters the *innermost* paused frame; when it returns,
// the stackless VM walks back up the chain by itself.
//
// When no top_cs is set (REPL, boot.py via pyexec) the previous behaviour
// is kept unchanged; making those paths resumable is follow-up work.

// ── Suspending where the abort can't pause (JSPI) ──
//
// Off the main chain the abort can't pause, so there the port used to keep
// running: a time.sleep() busy-waited, holding the whole board (the page, the
// device models) until it ended, and a long computation never let a frame
// end.  A host with JSPI (WebAssembly.Suspending and .promising) can suspend
// the whole WebAssembly stack, C frames and all, inside this import: it lets
// its own loop run (the device models, the page, the console) for up to ms
// (a frame at most, so Ctrl-C is seen) and returns 1.  A host without it, or
// a call it can't suspend (outside its frame loop), returns 0 at once, and
// the port does as before.
__attribute__((import_module("hw"), import_name("suspend")))
extern int32_t wasm_host_suspend(uint32_t ms);

// Asked first: a Suspending import called outside a promising call (an export the host calls
// while a frame is suspended, such as the debugger's evaluate) throws before the host sees it.
__attribute__((import_module("hw"), import_name("can_suspend")))
extern int32_t wasm_host_can_suspend(void);

/** Suspend the whole stack for up to ms (JSPI), where the host can: 1 if it did, 0 if not.
 *  The host drains the console's ring meanwhile (its onTick), so the spilled output moves into it here, as at a
 *  frame's end: that also ends the console's backpressure once the spill is down to half (port/serial.c).  Without it
 *  a frame that printed more than the ring holds stayed under backpressure (a 1 us budget) to its end, suspending at
 *  every check for a millisecond's wait and moving no output: 16,000 lines took two minutes under JSPI (Node 26,
 *  Chrome), two seconds without. */
int32_t wasm_suspend(uint32_t ms) {
    if (!wasm_host_can_suspend() || !wasm_host_suspend(ms)) {
        return 0;
    }
    serial_tx_flush_pending();
    return 1;
}

wasm_call_site_t wasm_call_site;

static mp_code_state_t *top_cs;      // top-level frame of the running code.py
static mp_code_state_t *resume_cs;   // innermost frame to resume, NULL = none
static mp_obj_t resume_value;        // stored in the paused call's result slot on resume
static mp_obj_t (*pause_poll)(void); // while set: resume only once it returns a value
static bool suspend_pending;         // a deferred pause (WFE/idle) is waiting for a safe point
static bool paused_at_call;          // resume_cs is paused at a call (a sleep, an input()), not at a loop's jump
static int background_depth;         // >0 while background callbacks run

void wasm_vm_set_top(mp_code_state_t *cs) {
    top_cs = cs;
    resume_cs = NULL;
    resume_value = MP_OBJ_NULL;
    pause_poll = NULL;
    suspend_pending = false;
    paused_at_call = false;
    wasm_call_site.code_state = NULL;
    wasm_call_site.sp = NULL;
}

mp_code_state_t *wasm_vm_take_resume(void) {
    mp_code_state_t *cs = resume_cs;
    if (cs != NULL && resume_value != MP_OBJ_NULL) {
        *cs->sp = resume_value;     // what the paused call returns
    }
    resume_cs = NULL;
    resume_value = MP_OBJ_NULL;
    paused_at_call = false;
    return cs;
}

// Called by port_step before resuming: false while a paused call (for
// example alarm.light_sleep_until_alarms) is still waiting.
bool wasm_vm_pause_ready(void) {
    if (pause_poll == NULL) {
        return true;
    }
    mp_obj_t result = pause_poll();
    if (result == MP_OBJ_NULL) {
        return false;
    }
    pause_poll = NULL;
    resume_value = result;
    return true;
}

bool wasm_vm_code_running(void) {
    return top_cs != NULL;
}

// Background callbacks are run through here (RUN_BACKGROUND_TASKS in mpconfigport.h, and the
// frame's own call in port/main.c), so the pause logic knows when they are running: a delay
// inside one must wait in place, never pause the program or raise in it.
void wasm_background_run_all(void) {
    background_depth++;
    background_callback_run_all();
    #if WASM_AUDIO_C
    // CircuitPython's own audio outputs refilled after the callbacks, a buffer at a time with the callbacks run
    // between, as a board's DMA paces them (port/audio_stream.c): still a background task, never preempted.
    // Only from the outermost run, never from one nested inside a callback: an MP3 decoder's input refill (a
    // callback) reading its card through Python (the sdcardio stand-in) runs the VM, whose hook runs the background
    // tasks again; a pull there took audio from the decoder in the middle of updating its input, its next frame's
    // sync word wasn't in the buffer yet, and it reported the stream done: a card's MP3 ended early, more often the
    // more the machine was loaded (more audio due at once).  A board's DMA refill is a background task, and those
    // never nest.
    if (background_depth == 1) {
        extern void wasm_audio_refill_paced(void);
        wasm_audio_refill_paced();
    }
    #endif
    #if CIRCUITPY_ESPULP
    // The ULP co-processor's time at its clock (port/ulp_sim.c), from the outermost run, as the other tasks.
    if (background_depth == 1) {
        extern void wasm_ulp_task(void);
        wasm_ulp_task();
    }
    #endif
    #if WASM_USB_DEVICE
    // usb_audio's host computer, a millisecond at a time (port/usb_audio_sim.c), from the outermost run only, as the
    // other tasks.
    if (background_depth == 1) {
        extern void wasm_usb_device_host_step(void);
        wasm_usb_device_host_step();
    }
    #endif
    #if CIRCUITPY_ESPNOW
    // ESP-NOW's received frames to the chip layer's receive callback (port/espnow_sim.c), as the Wi-Fi task on a board.
    if (background_depth == 1) {
        extern void wasm_espnow_task(void);
        wasm_espnow_task();
    }
    #endif
    #if CIRCUITPY_USB_HOST || CIRCUITPY_MAX3421E
    // The USB host's transfers and HID reports (port/usb_host_sim.c: what TinyUSB's host task delivers on a board,
    // for usb_host or a MAX3421E, whose interrupt line sets it going there), from the outermost run only, as the
    // audio refill.
    if (background_depth == 1) {
        extern void wasm_usb_host_task(void);
        wasm_usb_host_task();
    }
    #endif
    background_depth--;
    // A program waiting in C (CircuitPython's own wait loops: usb.core's transfers, a UART's read timeout) calls the
    // background tasks round and round and runs no bytecode, so the VM hook never pauses it: the host got no turn
    // until the wait ended (usb.core's read held the simulator for its whole timeout, a key typed meanwhile never
    // reaching it).  There, as mp_hal_delay_ms does in C, a host that can suspend the whole stack lets a frame go by
    // when the frame's budget is spent: only from the outermost run (never inside a background task: the MP3 lesson,
    // 411), only while a program runs inside the VM (not main.c's run at a frame's end, nor between programs).
    if (background_depth == 0 && top_cs != NULL && MP_STATE_THREAD(nlr_top) != NULL && budget_soft_expired()
        && wasm_suspend(0)) {
        budget_frame_start();
    }
}

static bool on_main_chain(mp_code_state_t *cs) {
    if (top_cs == NULL || cs == NULL) {
        return false;
    }
    #if MICROPY_STACKLESS
    while (cs->prev != NULL) {
        cs = cs->prev;
    }
    #endif
    return cs == top_cs;
}

// Is the call running now to `callee`, made straight from Python on the main
// chain (no C in between, so no C locals hold objects)?  For an explicit
// gc.collect() (gccollect.c), which can then collect at once.
bool wasm_vm_called_from_python(mp_obj_t callee) {
    #if MICROPY_ENABLE_VM_ABORT
    mp_code_state_t *cs = wasm_call_site.code_state;
    mp_obj_t *sp = wasm_call_site.sp;
    return top_cs != NULL && background_depth == 0 && cs != NULL && sp != NULL
           && sp[0] == callee && on_main_chain(cs);
    #else
    (void)callee;
    return false;
    #endif
}

// nlr_jump_abort() lands at the nlr_push in port_frame, and nlr restores
// the Python stack pointer saved there — which would silently free every
// frame pushed since (all the frames we are about to resume).  Remember
// where the Python stack really was so the landing can put it back.
static void *abort_pystack_cur;

static void request_abort(uint32_t reason) {
    #if MICROPY_ENABLE_PYSTACK
    abort_pystack_cur = MP_STATE_THREAD(pystack_cur);
    #endif
    port_mem.vm_abort_reason = reason;
    mp_sched_vm_abort();
}

// Called from the abort landing in port_frame (port/main.c).
void wasm_vm_abort_landed(void) {
    #if MICROPY_ENABLE_PYSTACK
    if (resume_cs != NULL && abort_pystack_cur != NULL) {
        MP_STATE_THREAD(pystack_cur) = abort_pystack_cur;   // keep paused frames alive
    }
    abort_pystack_cur = NULL;
    #endif
}

// ── wasm_vm_hook_loop ──
//
// Called at every backwards branch (MICROPY_VM_HOOK_LOOP), right before
// the VM's pending-event check.  ip/sp/exc_sp_idx of `cs` were just saved,
// so if we schedule the abort here it fires in that same check, with the
// frame fully resumable.

void wasm_vm_hook_loop(void *p) {
    #if MICROPY_ENABLE_VM_ABORT
    mp_code_state_t *cs = p;
    // Python run by a background task (the audio "DMA" pulling an MP3 from a card whose block device is a Python
    // stand-in, sdcardio) is never paused or aborted here, as a board's background work is never preempted: an
    // abort had no handler there ("uncaught NLR", when no program ran), and a suspension handed the host a stack
    // stopped inside a background task (the board hung), now and then, as the frame's budget fell.
    if (background_depth > 0) {
        return;
    }
    // An exception waiting to be raised (supervisor.reload() was just called, Ctrl-C was typed)
    // is raised by the check this hook runs in front of, as on a board.  A pause asked for here
    // would be taken first, and the program resumed past that check: it ran on to the next one,
    // through the statement after reload() (review finding R51).  A wait that was to pause
    // here (wasm_wfe) is over too.
    if (MP_STATE_THREAD(mp_pending_exception) != MP_OBJ_NULL) {
        suspend_pending = false;
        port_mem.wakeup_ms = 0;
        return;
    }
    if (top_cs == NULL) {
        // Legacy path (REPL / boot.py): unchanged behaviour.
        if (budget_soft_expired()) {
            request_abort(VM_ABORT_BUDGET);
        }
        return;
    }
    bool budget = budget_soft_expired();
    if (!budget && !suspend_pending) {
        return;
    }
    if (!on_main_chain(cs)) {
        // Python called from C: the abort can't resume it, but a host that can
        // suspend the whole stack lets a frame go by here (and the budget
        // starts again after it).
        if (budget && wasm_suspend(0)) {
            budget_frame_start();
        }
        return;
    }
    resume_cs = cs;
    resume_value = MP_OBJ_NULL;
    paused_at_call = false;
    uint32_t reason = suspend_pending ? VM_ABORT_WFE : VM_ABORT_BUDGET;
    suspend_pending = false;
    request_abort(reason);
    #else
    (void)p;
    #endif
}

// ── wasm_wfe ──
//
// Wait For Event.  Called via MICROPY_INTERNAL_WFE when the VM is idle
// (e.g. select/poll timeouts).  This runs inside a C function whose return
// value we can't supply, so the pause is deferred to the next safe
// backwards branch; wakeup_ms gates the resume.

// select's waits where the host can't suspend (no JSPI): a wait in modselect.c's C loop (select.select,
// poll.poll, poll.ipoll, called straight from Python with positional arguments) spun out its timeout, the page frozen
// through it (asyncio's idle waits: CircuitPython's asyncio waits in poller.ipoll).  Paused at the call instead (as
// time.sleep is), the same call is asked again with a timeout of 0 each frame, and returns as soon as something is
// ready or at its deadline: the result the call would have given.  (wasm_call_site: sp[0] the callee; CALL_METHOD's
// [fn, self or NULL, args], CALL_FUNCTION's [fn, args]; unum the counts.)  Anything else waits as before.
#include "py/objtype.h"
bool wasm_vm_pause_call(mp_obj_t callee, mp_obj_t (*poll)(void));
static mp_obj_t sel_fn, sel_self;
static mp_obj_t sel_args[6];
static size_t sel_n, sel_timeout_idx;
static int sel_kind;                    // 1 select.select, 2 poll.poll, 3 poll.ipoll
static int64_t sel_deadline;            // -1: none (no timeout)

static mp_obj_t select_attr(const char *name_unused, qstr q, mp_obj_t obj) {
    (void)name_unused;
    mp_obj_t dest[2] = { MP_OBJ_NULL, MP_OBJ_NULL };
    mp_load_method_maybe(obj, q, dest);
    return dest[0];
}

static mp_obj_t sel_call(mp_obj_t fn, bool with_self, size_t n, const mp_obj_t *args) {
    mp_obj_t a[8];
    size_t k = 0;
    if (with_self) {
        a[k++] = sel_self;
    }
    for (size_t i = 0; i < n && k < 8; i++) {
        a[k++] = args[i];
    }
    return mp_call_function_n_kw(fn, k, 0, a);
}

static mp_obj_t select_wait_poll(void) {
    bool due = sel_deadline >= 0 && (int64_t)mp_hal_ticks_ms() >= sel_deadline;
    mp_obj_t args[6];
    memcpy(args, sel_args, sizeof(args));
    size_t n = sel_n;
    if (sel_timeout_idx >= n) {                  // no timeout given (wait forever): asked again with one of 0
        n = sel_timeout_idx + 1;
    }
    args[sel_timeout_idx] = MP_OBJ_NEW_SMALL_INT(0);
    if (sel_kind == 1) {
        mp_obj_t r = sel_call(sel_fn, false, n, args);
        size_t len;
        mp_obj_t *t;
        mp_obj_get_array(r, &len, &t);
        bool ready = false;
        for (size_t i = 0; i < len; i++) {
            ready = ready || mp_obj_get_int(mp_obj_len(t[i])) > 0;
        }
        return (ready || due) ? r : MP_OBJ_NULL;
    }
    mp_obj_t poll_fn = select_attr(NULL, MP_QSTR_poll, sel_self);
    mp_obj_t zero = MP_OBJ_NEW_SMALL_INT(0);
    mp_obj_t events = sel_call(poll_fn, true, 1, &zero);      // (the poll type's own function: self first)
    bool ready = mp_obj_get_int(mp_obj_len(events)) > 0;
    if (!ready && !due) {
        return MP_OBJ_NULL;
    }
    return sel_kind == 2 ? events : sel_call(sel_fn, true, n, args);
}

static bool try_pause_select(int timeout_ms) {
    #if MICROPY_ENABLE_VM_ABORT
    mp_obj_t *sp = wasm_call_site.sp;
    if (sp == NULL || top_cs == NULL || background_depth > 0 || ((wasm_call_site.unum >> 8) & 0xff) != 0) {
        return false;
    }
    size_t n = wasm_call_site.unum & 0xff;
    mp_obj_t fn = sp[0];
    static mp_obj_t select_select_fn = MP_OBJ_NULL, poll_type = MP_OBJ_NULL;
    if (select_select_fn == MP_OBJ_NULL) {
        mp_obj_t mod = mp_import_name(MP_QSTR_select, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
        select_select_fn = select_attr(NULL, MP_QSTR_select, mod);
        mp_obj_t poller = mp_call_function_0(select_attr(NULL, MP_QSTR_poll, mod));
        poll_type = MP_OBJ_FROM_PTR(mp_obj_get_type(poller));
    }
    sel_kind = 0;
    const mp_obj_t *args;
    if (fn == select_select_fn) {                          // select.select(r, w, x[, timeout])
        bool method_form = sp[1] == MP_OBJ_NULL;
        args = method_form ? sp + 2 : sp + 1;
        if (n < 3 || n > 4) {
            return false;
        }
        sel_kind = 1;
        sel_timeout_idx = 3;
    } else if (sp[1] != MP_OBJ_NULL && MP_OBJ_FROM_PTR(mp_obj_get_type(sp[1])) == poll_type) {
        // (poller.poll(...) / poller.ipoll(...): LOAD_METHOD left the poll type's own function in sp[0])
        mp_obj_t pf = select_attr(NULL, MP_QSTR_poll, sp[1]), ipf = select_attr(NULL, MP_QSTR_ipoll, sp[1]);
        sel_kind = fn == pf ? 2 : fn == ipf ? 3 : 0;
        args = sp + 2;
        if (sel_kind == 0 || n > 2) {
            return false;
        }
        sel_timeout_idx = 0;
        sel_self = sp[1];
    } else {
        return false;
    }
    sel_fn = fn;
    sel_n = n;
    for (size_t i = 0; i < n; i++) {
        sel_args[i] = args[i];
    }
    sel_deadline = timeout_ms < 0 ? -1 : (int64_t)mp_hal_ticks_ms() + timeout_ms;
    return wasm_vm_pause_call(fn, select_wait_poll);     // doesn't return when it pauses
    #else
    (void)timeout_ms;
    return false;
    #endif
}

void wasm_wfe(int timeout_ms) {
    #if MICROPY_ENABLE_VM_ABORT
    // A wait in C (select.select's, poll's: their loops call this between polls): where the host can suspend the whole
    // stack (JSPI), its loop runs now (the serial input, the device models) for up to a frame, as a board's interrupts
    // come in while it waits, and the caller polls again.  (Deferred to the next backwards branch, as below, a C loop
    // never reached it: select.select spun out its whole timeout while input typed meanwhile waited for it to end.)
    // Not inside a background task (the MP3 lesson: see mp_hal_delay_ms).
    if (background_depth == 0 && timeout_ms != 0 && wasm_suspend(timeout_ms < 0 ? 1000 : (uint32_t)timeout_ms)) {
        budget_frame_start();
        return;
    }
    // Without JSPI: a wait in select's or poll's C loop pauses the call (above).
    if (timeout_ms != 0 && try_pause_select(timeout_ms)) {
        return;
    }
    port_mem.wakeup_ms = timeout_ms < 0 ? 0 : mp_hal_ticks_ms() + (uint32_t)timeout_ms;
    if (top_cs == NULL) {
        request_abort(VM_ABORT_WFE);    // legacy path
    } else {
        suspend_pending = true;
    }
    #else
    (void)timeout_ms;
    #endif
}

// ── mp_hal_delay_ms ──
//
// time.sleep() and every internal delay (display start-up, bus timing)
// end up here.  Only a direct time.sleep() call from a frame on the main
// chain is paused — exactly at the call, so code after the sleep runs
// after the delay, and time.monotonic() has advanced.  Everything else
// blocks for the requested time, because its C caller must keep running.

static mp_obj_t time_sleep_fn(void) {
    static mp_obj_t fn = MP_OBJ_NULL;
    if (fn == MP_OBJ_NULL) {
        extern const mp_obj_module_t time_module;
        mp_map_elem_t *e = mp_map_lookup(&time_module.globals->map,
            MP_OBJ_NEW_QSTR(MP_QSTR_sleep), MP_MAP_LOOKUP);
        fn = e ? e->value : mp_const_none;
    }
    return fn;
}

// Pause at the Python call that is running right now, if that call is to
// `callee` and the calling frame is on the main chain.  Doesn't return when
// it pauses (the VM unwinds to port_frame).
static bool pause_at_call(mp_obj_t callee) {
    #if MICROPY_ENABLE_VM_ABORT
    mp_code_state_t *cs = wasm_call_site.code_state;
    mp_obj_t *sp = wasm_call_site.sp;
    if (top_cs == NULL || background_depth > 0 || cs == NULL || sp == NULL) {
        return false;
    }
    if (sp[0] != callee || !on_main_chain(cs)) {
        return false;   // called from C, or Python called from C
    }
    cs->ip = wasm_call_site.ip;
    cs->sp = sp;
    cs->exc_sp_idx = wasm_call_site.exc_sp_idx;
    resume_cs = cs;
    paused_at_call = true;
    suspend_pending = false;
    request_abort(VM_ABORT_WFE);
    mp_handle_pending(true);    // jumps to the abort landing in port_frame
    #else
    (void)callee;
    #endif
    return false;   // only reached if the abort couldn't fire
}

// The pause state is set before pause_at_call(), which doesn't return when
// it pauses.  If it can't pause (a delay in C, or in a background task while
// code.py is already paused in a sleep), put back what was there: clearing
// it would end that other, paused sleep early.  (Found through the MagTag
// Slideshow guide: the e-paper's background work cut a time.sleep(8) to ~1 s.)
static bool try_pause_for_sleep(mp_uint_t ms) {
    if (top_cs == NULL) {
        return false;
    }
    uint32_t saved_wakeup = port_mem.wakeup_ms;
    mp_obj_t saved_value = resume_value;
    port_mem.wakeup_ms = mp_hal_ticks_ms() + ms;
    resume_value = mp_const_none;            // time.sleep() returns None
    if (pause_at_call(time_sleep_fn())) {
        return true;
    }
    resume_value = saved_value;
    port_mem.wakeup_ms = saved_wakeup;
    return false;
}

// Pause the call to `callee` until poll() returns a value, which becomes the
// call's result.  Returns false (without pausing) if it can't pause here.
bool wasm_vm_pause_call(mp_obj_t callee, mp_obj_t (*poll)(void)) {
    if (top_cs == NULL) {
        return false;
    }
    mp_obj_t (*saved_poll)(void) = pause_poll;
    pause_poll = poll;
    if (pause_at_call(callee)) {
        return true;
    }
    pause_poll = saved_poll;                 // see try_pause_for_sleep()
    return false;
}

// ── Sleep checks: each time.sleep() against the clock ──
// A sleep that ends before its time (as a simulator bug once made a
// slideshow's do) or long after it is counted, for a host to report
// (wasm_sleep_report; the Learning Guide survey flags them).
static struct {
    uint32_t count, early, late, worst_early_ms, worst_late_ms;
    uint32_t open, start_ms, want_ms;
} sleep_acct;

static void sleep_begin(uint32_t ms) {
    sleep_acct.open = 1;
    sleep_acct.start_ms = mp_hal_ticks_ms();
    sleep_acct.want_ms = ms;
}

// The sleep that began last is over (the paused call resumed, or the busy
// wait ended): how long did it take, against what was asked?
void wasm_sleep_end(void) {
    if (!sleep_acct.open) {
        return;
    }
    sleep_acct.open = 0;
    uint32_t got = mp_hal_ticks_ms() - sleep_acct.start_ms, want = sleep_acct.want_ms;
    sleep_acct.count++;
    if (got + 1 < want) {                       // a millisecond's tick of slack
        sleep_acct.early++;
        if (want - got > sleep_acct.worst_early_ms) {
            sleep_acct.worst_early_ms = want - got;
        }
    } else if (got > want + 50 + want / 10) {    // frames are ~16 ms apart: late means well beyond that
        sleep_acct.late++;
        if (got - want > sleep_acct.worst_late_ms) {
            sleep_acct.worst_late_ms = got - want;
        }
    }
}

// An exception is waiting (Ctrl-C's KeyboardInterrupt, a reset's SystemExit, a reload) while the
// VM is paused: the pause ends now, as a board's sleep or input() ends at Ctrl-C, not when the
// sleep's time is up or a line has been typed.  Called by port_step before it resumes.  Returns
// the exception when the pause is at a call, for port_step to raise there (the call doesn't
// return a value: it raises, and a try around it catches it); MP_OBJ_NULL when nothing is
// waiting, or when the pause is at a loop's jump, where the VM raises it itself as it goes on.
mp_obj_t wasm_vm_interrupt_pause(void) {
    mp_obj_t exc = MP_STATE_THREAD(mp_pending_exception);
    if (exc == MP_OBJ_NULL) {
        return MP_OBJ_NULL;
    }
    port_mem.wakeup_ms = 0;
    sleep_acct.open = 0;                // interrupted, not a sleep that ended early
    if (resume_cs == NULL || !paused_at_call) {
        return MP_OBJ_NULL;
    }
    MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_NULL;
    pause_poll = NULL;
    resume_value = MP_OBJ_NULL;
    return exc;
}

// 0: sleeps finished, 1: ended early, 2: ended late, 3: the worst early (ms),
// 4: the worst late (ms); 99 resets the counts.
__attribute__((export_name("wasm_sleep_report")))
uint32_t wasm_sleep_report(uint32_t what) {
    switch (what) {
        case 0: return sleep_acct.count;
        case 1: return sleep_acct.early;
        case 2: return sleep_acct.late;
        case 3: return sleep_acct.worst_early_ms;
        case 4: return sleep_acct.worst_late_ms;
        case 99: memset(&sleep_acct, 0, sizeof(sleep_acct)); return 0;
        default: return 0;
    }
}

void mp_hal_delay_ms(mp_uint_t ms) {
    if (ms > 0) {
        sleep_begin(ms);
    }
    if (top_cs == NULL) {
        // No program is running: the board is starting or idle, or a background task runs
        // between two programs (a display's start-up or stop sequence).  There is nothing to
        // pause, so no pause is asked for.  One asked for here (as it was) stayed waiting and
        // was taken by the next program at its first check, in the middle of whatever that
        // was: an import of a Python library came apart, "KeyError: __main__" (review finding
        // R53).  The delay itself isn't waited out, as before.
        sleep_acct.open = 0;    // not a program's sleep
        return;
    }
    if (try_pause_for_sleep(ms)) {
        return;
    }
    // Can't pause here (Python called from C, or a delay in C): suspend the whole
    // stack, a frame at a time, if the host can (JSPI); otherwise busy-wait.
    mp_uint_t start = mp_hal_ticks_ms();
    while ((mp_uint_t)(mp_hal_ticks_ms() - start) < ms) {
        mp_uint_t left = ms - (mp_uint_t)(mp_hal_ticks_ms() - start);
        // (Not inside a background task: suspended there, the host's next frame ran the background tasks again
        // while this one was stopped half-way, re-entering it: an MP3 read from a card whose block device is a
        // Python stand-in came apart a fifth of a second in, on every host with JSPI.  There it waits in place.)
        if (background_depth == 0 && wasm_suspend(left)) {
            budget_frame_start();
        }
        RUN_BACKGROUND_TASKS;
        if (background_depth > 0 || MP_STATE_THREAD(nlr_top) == NULL) {
            // A delay inside a background task (a display's refresh sequence), or outside the VM:
            // nothing here can catch an exception, so one that's waiting (Ctrl-C, a reset) stays
            // for the VM to raise, and ends this delay, as CircuitPython's own mp_hal_delay_ms
            // ends when interrupted.  Raised here it had no handler: "uncaught NLR", abort().
            if (mp_hal_is_interrupted()) {
                sleep_acct.open = 0;    // interrupted, not a sleep that ended early
                break;
            }
        } else {
            mp_handle_pending(true);    // lets Ctrl-C raise KeyboardInterrupt
        }
    }
    wasm_sleep_end();
}

