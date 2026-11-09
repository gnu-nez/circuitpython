// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Inspired by ports/wasm/supervisor/supervisor.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/port_step.c — Port lifecycle state machine.
//
// Two execution models, selected by build flag:
//
//   MICROPY_VM_YIELD_ENABLED (Option 1):
//     Carried forward from ports/wasm.  The VM yields by returning
//     MP_VM_RETURN_SUSPEND — a clean C stack unwind.  Resume enters
//     at the innermost code_state via mp_vm_yield_state.  Requires
//     upstream py/vm.c modifications (already in our fork).
//     Handles imports, constructors, nested calls correctly.
//
//   MICROPY_ENABLE_VM_ABORT (Option 3):
//     abort-resume via nlr_jump_abort.  Budget enforcement is deferred
//     until the first HOOK_LOOP (backwards branch).  Setup/import code
//     runs to completion on the first frame.  Once the main loop starts,
//     ip/sp saved by HOOK_LOOP are always current.
//
// Both share: core_init(), cleanup_between_runs(), step_repl(), and
// the frame loop structure in main.c.  The VM is long-lived (Option B):
// initialized once, persists across code/REPL transitions.
//
// Design refs:
//   ports/wasm/supervisor/supervisor.c     (_core_init, wasm_frame, vm_yield_step)
//   ports/wasm/design/abort-resume.md      (halt/resume comparison)
//   design/behavior/04-script-execution.md (boot, code, REPL sequence)
//   design/behavior/05-vm-lifecycle.md     (cleanup_after_vm, start_mp)
//   design/behavior/06-runtime-environments.md (frame budget, abort-resume)

#include <stdbool.h>
#include <string.h>

#include "port/port_step.h"
#include "port/port_memory.h"
#include "port/hal.h"
#include "port/constants.h"

#include "py/runtime.h"
#include "py/gc.h"
#include "py/bc.h"
#include "py/objfun.h"
#include "py/mphal.h"
#include "py/cstack.h"
#include "supervisor/compile.h"
#include "supervisor/shared/serial.h"
#include "shared/runtime/pyexec.h"
#include "common-hal/microcontroller/Pin.h"

#if CIRCUITPY_KEYPAD
#include "shared-module/keypad/__init__.h"
#endif
#if CIRCUITPY_RTC
#include "shared-bindings/rtc/__init__.h"
#endif

#if CIRCUITPY_DISPLAYIO
#include "board_display.h"
#include "shared-bindings/displayio/__init__.h"
#endif

#if CIRCUITPY_STATUS_BAR
#include "supervisor/shared/status_bar.h"
#endif

#if MICROPY_ENABLE_PYSTACK
#include "py/pystack.h"
#endif

#if MICROPY_VFS_POSIX
#include "extmod/vfs.h"
#include "extmod/vfs_posix.h"
#endif

// ── vm_yield forward declarations (Option 1) ──

#if MICROPY_VM_YIELD_ENABLED
extern void vm_yield_set_frame_start(void);
extern void vm_yield_start(mp_code_state_t *cs);
extern int  vm_yield_step(void);
extern void vm_yield_stop(void);
extern bool vm_yield_code_running(void);
extern int  vm_yield_delay_active(void);
#endif

// ── State ──

static bool _repl_initialized = false;

// Deep sleep (common-hal/alarm): code.py ends, the port waits for an alarm,
// then boots again with a fresh VM and runs the same file.
#if CIRCUITPY_ALARM
#include "shared-bindings/alarm/__init__.h"
#include "common-hal/alarm/__init__.h"

bool wasm_alarm_usb_power(void);        // common-hal/alarm: powered over USB (pretend sleep) or battery
void wasm_alarm_enter_deep_sleep(void);   // common-hal/alarm: pins reset, but for preserve_dios
void wasm_alarm_wake_reset(void);         // common-hal/alarm: a real deep sleep's wake resets the chip
void wasm_sleep_end(void);           // port/vm_abort.c: sleep checks
#endif
static char _code_path[256];
static bool _waking;
static bool _rerun;               // supervisor.reload(): run _code_path again
static bool _has_run;             // a program has run on this VM (so the next one gets a fresh VM)

// VM pause/resume bookkeeping (port/vm_abort.c).
extern bool wasm_vm_pause_ready(void);
extern void wasm_vm_set_top(mp_code_state_t *cs);
extern mp_code_state_t *wasm_vm_take_resume(void);

// Only used in Option 3 (abort-resume).  Option 1 uses vm_yield's state.
#if MICROPY_ENABLE_VM_ABORT
static mp_code_state_t *_code_state = NULL;
#endif

// ── Phase transitions ──

void port_step_start_boot(void) {
    port_mem.state.phase = PHASE_BOOT;
    port_mem.state.sub_phase = SUB_START_MP;
}

void port_step_start_code(void) {
    port_mem.state.phase = PHASE_CODE;
    port_mem.state.sub_phase = SUB_START_MP;
}

void port_step_start_repl(void) {
    port_mem.state.phase = PHASE_REPL;
    port_mem.state.sub_phase = 0;
    _repl_initialized = false;
}

void port_step_go_idle(void) {
    port_mem.state.phase = PHASE_IDLE;
    port_mem.state.sub_phase = 0;
}

void port_step_soft_reboot(void) {
    reset_all_pins();
    release_unclaimed_pin_roles();     // never-reset pins (a display, its backlight) keep theirs
    #if MICROPY_VM_YIELD_ENABLED
    vm_yield_stop();
    #endif
    #if MICROPY_ENABLE_VM_ABORT
    _code_state = NULL;
    wasm_vm_set_top(NULL);
    #endif
    port_step_go_idle();
}

uint32_t port_step_phase(void) {
    return port_mem.state.phase;
}

// ── VM initialization (once) ──
//
// Mirrors _core_init() from ports/wasm/supervisor/supervisor.c.
// Called once from step_init on the first chassis_frame after port_init.
// The VM persists across code/REPL transitions (Option B).

static void core_init(void) {
    #if MICROPY_PY_THREAD
    mp_thread_init();
    #endif

    // The C stack check's limit: half of the 512 KB WebAssembly stack
    // (Makefile -z stack-size).  The Unix port's 40 KB was too tight here:
    // WebAssembly frames, with pointers spilled to the shadow stack
    // (wasm-opt --spill-pointers), are bigger than a board's native ones, so
    // importing a chain of 8 .py libraries (adafruit_rsa's) ran out.
    mp_uint_t stack_size = 256 * 1024;
    mp_cstack_init_with_sp_here(stack_size);

    gc_init(port_gc_heap(), port_gc_heap() + port_gc_heap_size());

    #if MICROPY_ENABLE_PYSTACK
    mp_pystack_init(port_pystack(0), port_pystack_end(0));
    #endif

    mp_init();

    #if CIRCUITPY_DISPLAYIO
    board_init();   // the board's built-in devices (board.DISPLAY, ...)
    // As main.c does after board_init(): a built-in display becomes the
    // primary one (supervisor.runtime.display).
    common_hal_displayio_auto_primary_display();
    #endif

    #if CIRCUITPY_STATUS_BAR
    supervisor_status_bar_init();
    supervisor_status_bar_start();
    #endif

    #if MICROPY_VFS_POSIX
    {
        mp_obj_t args[2] = {
            MP_OBJ_TYPE_GET_SLOT(&mp_type_vfs_posix, make_new)(
                &mp_type_vfs_posix, 0, 0, NULL),
            MP_OBJ_NEW_QSTR(MP_QSTR__slash_),
        };
        mp_vfs_mount(2, args, (mp_map_t *)&mp_const_empty_map);
        MP_STATE_VM(vfs_cur) = MP_STATE_VM(vfs_mount_table);
    }
    #endif

    // sys.path as CircuitPython's main.c sets it: '', '/', '.frozen', '/lib',
    // so libraries in CIRCUITPY/lib import as they do on a board.
    mp_sys_path = mp_obj_new_list(0, NULL);
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR_));
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR__slash_));
    #if MICROPY_MODULE_FROZEN
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR__dot_frozen));
    #endif
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR__slash_lib));
    mp_obj_list_init(MP_OBJ_TO_PTR(mp_sys_argv), 0);

    port_mem.vm_flags |= VM_FLAG_INITIALIZED;
}

// ── Cleanup between runs (Option B) ──
//
// Targeted reset: release hardware claims, clear pending state.
// VM stays alive — GC heap, module cache, VFS, display all persist.

static void cleanup_between_runs(void) {
    #if CIRCUITPY_RTC
    rtc_reset();        // rtc.set_time_source() lasts one run, as on a board
    #endif
    #if CIRCUITPY_KEYPAD
    keypad_reset();     // stop scanners left over from the last run
    #endif
    MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_NULL;
    #if MICROPY_ENABLE_VM_ABORT
    MP_STATE_VM(vm_abort) = false;
    #endif
    reset_all_pins();
    release_unclaimed_pin_roles();     // never-reset pins (a display, its backlight) keep theirs
}

// Start over as after a reset: release the board's devices, then a fresh GC
// heap, VM and board_init().  Used when the chip wakes from deep sleep.
static void vm_restart(void) {
    #if CIRCUITPY_DISPLAYIO
    board_deinit();
    common_hal_displayio_release_displays();
    #endif
    #if CIRCUITPY_KEYPAD
    keypad_reset();
    #endif
    reset_all_pins();
    release_unclaimed_pin_roles();     // never-reset pins (a display, its backlight) keep theirs
    port_mem.vm_flags &= ~VM_FLAG_INITIALIZED;
    core_init();
}

// ── Frame dispatch ──

static uint32_t step_init(void) {
    if (!(port_mem.vm_flags & VM_FLAG_INITIALIZED)) {
        core_init();
    }
    port_step_go_idle();
    return RC_DONE;
}

static uint32_t step_idle(void) {
    return RC_DONE;
}

static uint32_t step_boot(void) {
    switch (port_mem.state.sub_phase) {
    case SUB_START_MP:
        port_mem.state.sub_phase = SUB_EXECUTE;
        return RC_YIELD;

    case SUB_EXECUTE: {
        pyexec_result_t result;
        pyexec_file_if_exists("boot.py", &result);
        port_step_go_idle();
        return RC_DONE;
    }

    default:
        port_step_go_idle();
        return RC_DONE;
    }
}

// ── step_code: Option 1 (vm_yield) ──

#if MICROPY_VM_YIELD_ENABLED

static uint32_t step_code(void) {
    switch (port_mem.state.sub_phase) {
    case SUB_START_MP:
        cleanup_between_runs();
        {
            char *path = port_input_buf();
            mp_code_state_t *cs = (path[0] != '\0')
                ? cp_compile_file(path)
                : NULL;
            if (!cs) {
                port_step_go_idle();
                return RC_DONE;
            }
            vm_yield_start(cs);
        }
        port_mem.state.sub_phase = SUB_EXECUTE;
        return RC_YIELD;

    case SUB_EXECUTE: {
        vm_yield_set_frame_start();
        int ret = vm_yield_step();
        if (ret == 0 || ret == 2) {
            // Completed or exception
            port_mem.state.sub_phase = SUB_CLEANUP;
            return RC_YIELD;
        }
        // Yielded — call again next frame
        return RC_YIELD;
    }

    case SUB_CLEANUP:
        port_step_go_idle();
        return RC_DONE;

    default:
        port_step_go_idle();
        return RC_DONE;
    }
}

#endif // MICROPY_VM_YIELD_ENABLED

// ── step_code: Option 3 (abort-resume) ──

#if MICROPY_ENABLE_VM_ABORT

static uint32_t step_code(void) {
    switch (port_mem.state.sub_phase) {
    case SUB_START_MP:
        // Targeted cleanup + compile OUTSIDE the abort boundary.
        // Compilation is synchronous C code that runs to completion.
        // Only bytecode execution (SUB_EXECUTE) is abort-resumable.
        cleanup_between_runs();
        if (!_waking && !_rerun && _has_run) {
            // Every run starts with a fresh VM, as on a board (each reload
            // restarts it): nothing carries over from the last program, such
            // as modules it imported or objects holding pins that were reset.
            // ISSUES.md #21.
            vm_restart();
        }
        _has_run = true;
        if (!_waking && !_rerun) {
            // A new run: remember the file, so a deep-sleep wake can run it again.
            strncpy(_code_path, port_input_buf(), sizeof(_code_path) - 1);
            _code_path[sizeof(_code_path) - 1] = '\0';
        }
        _code_state = (_code_path[0] != '\0')
            ? cp_compile_file(_code_path)
            : NULL;
        #if CIRCUITPY_ALARM
        wasm_alarm_boot(_waking);
        shared_alarm_save_wake_alarm(common_hal_alarm_record_wake_alarm());
        #endif
        _waking = false;
        _rerun = false;
        if (!_code_state) {
            port_step_go_idle();
            return RC_DONE;
        }
        wasm_vm_set_top(_code_state);   // frames chained to this one may pause
        port_mem.state.sub_phase = SUB_EXECUTE;
        return RC_YIELD;

    case SUB_EXECUTE:
        // If sleeping (WFE abort set a deadline), skip the VM until
        // the deadline passes.  HAL and background callbacks still run.
        if (port_mem.wakeup_ms > 0 &&
            mp_hal_ticks_ms() < port_mem.wakeup_ms) {
            return RC_YIELD;
        }
        port_mem.wakeup_ms = 0;
        // A paused call that waits for something (light sleep) resumes only
        // once it has its result.
        if (!wasm_vm_pause_ready()) {
            return RC_YIELD;
        }
        wasm_sleep_end();                   // a paused time.sleep() is over (sleep checks)

        // Execute compiled bytecode.  Runs inside port_frame's
        // nlr_set_abort boundary.  If the VM aborts (budget expired),
        // code_state->ip/sp were saved by HOOK_LOOP, and next frame
        // we re-enter here to resume via mp_execute_bytecode.
        if (_code_state) {
            // Resume the innermost paused frame if there is one; the
            // stackless VM returns up the chain to _code_state by itself.
            mp_code_state_t *cs = wasm_vm_take_resume();
            if (cs == NULL) {
                cs = _code_state;
            }
            mp_globals_set(cs->fun_bc->context->module.globals);
            mp_vm_return_kind_t kind = mp_execute_bytecode(cs, MP_OBJ_NULL);
            if (kind == MP_VM_RETURN_EXCEPTION) {
                // The VM leaves the exception in the top frame's state[0].
                mp_obj_t exc = _code_state->state[0];
                #if CIRCUITPY_SUPERVISOR
                if (mp_obj_get_type(exc) == &mp_type_ReloadException) {
                    // supervisor.reload(): a fresh VM runs the same file again.
                    mp_printf(&mp_plat_print, "\nsoft reboot\n");
                    _code_state = NULL;
                    wasm_vm_set_top(NULL);
                    vm_restart();
                    _waking = false;
                    _rerun = true;
                    port_mem.state.sub_phase = SUB_START_MP;
                    return RC_YIELD;
                }
                #endif
                #if CIRCUITPY_ALARM
                if (mp_obj_get_type(exc) == &mp_type_DeepSleepRequest) {
                    // What it waits for goes to the host in an escape sequence
                    // the console doesn't show (the page's status, MCP's state).
                    // Then, over USB, what CircuitPython prints; on battery the
                    // chip really sleeps and says nothing.
                    char alarms[160];
                    mp_printf(&mp_plat_print, "\x1b]cpwasm;deep-sleep;%s\x1b\\",
                        wasm_alarm_describe(alarms, sizeof(alarms)));
                    if (wasm_alarm_usb_power()) {
                        mp_printf(&mp_plat_print, "\nPretending to deep sleep until alarm, CTRL-C or file write.\n");
                    }
                    wasm_alarm_enter_deep_sleep();     // pins reset, but for preserve_dios
                    _code_state = NULL;
                    wasm_vm_set_top(NULL);
                    port_mem.state.sub_phase = SUB_DEEP_SLEEP;
                    return RC_YIELD;
                }
                #endif
                if (!mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(mp_obj_get_type(exc)),
                    MP_OBJ_FROM_PTR(&mp_type_SystemExit))) {
                    mp_obj_print_exception(&mp_plat_print, exc);
                }
            }
            _code_state = NULL;
            wasm_vm_set_top(NULL);
        }
        port_mem.state.sub_phase = SUB_CLEANUP;
        return RC_YIELD;

    #if CIRCUITPY_ALARM
    case SUB_DEEP_SLEEP:
        // The chip sleeps; the device models keep running.  Ctrl-C cancels.
        if (MP_STATE_THREAD(mp_pending_exception) != MP_OBJ_NULL) {
            MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_NULL;
            alarm_reset();
            mp_printf(&mp_plat_print, "\nKeyboardInterrupt: deep sleep cancelled\n");
            port_step_go_idle();
            return RC_DONE;
        }
        if (!wasm_alarm_deep_sleep_poll()) {
            return RC_YIELD;
        }
        if (wasm_alarm_usb_power()) {
            mp_printf(&mp_plat_print, "Woken up by alarm.\n");
        }
        alarm_reset();
        wasm_alarm_wake_reset();        // on battery the chip resets: pin holds go
        vm_restart();                   // a fresh heap, VM and board
        _waking = true;
        port_mem.state.sub_phase = SUB_START_MP;
        return RC_YIELD;
    #endif

    case SUB_CLEANUP:
        _code_state = NULL;
        wasm_vm_set_top(NULL);
        // code.py has ended (or stopped with an error): its pins are reset now,
        // as CircuitPython's cleanup_after_vm resets them before "Code done
        // running." (a lit LED goes off); never-reset and held pins keep theirs.
        reset_all_pins();
        release_unclaimed_pin_roles();
        port_step_go_idle();
        return RC_DONE;

    default:
        port_step_go_idle();
        return RC_DONE;
    }
}

#endif // MICROPY_ENABLE_VM_ABORT

// ── step_repl (shared by both options) ──

static uint32_t step_repl(void) {
    if (!_repl_initialized) {
        cleanup_between_runs();
        pyexec_event_repl_init();
        _repl_initialized = true;
    }

    #if MICROPY_VM_YIELD_ENABLED
    vm_yield_set_frame_start();
    #endif

    while (serial_bytes_available()) {
        int c = serial_read();
        int ret = pyexec_event_repl_process_char(c);
        if (ret & PYEXEC_FORCED_EXIT) {
            _repl_initialized = false;
            port_step_soft_reboot();
            return RC_DONE;
        }
    }

    return RC_DONE;
}

// ── Main dispatch ──

uint32_t port_step(void) {
    switch (port_mem.state.phase) {
    case PHASE_INIT:  return step_init();
    case PHASE_IDLE:  return step_idle();
    case PHASE_BOOT:  return step_boot();
    case PHASE_CODE:  return step_code();
    case PHASE_REPL:  return step_repl();
    default:          return RC_ERROR;
    }
}
