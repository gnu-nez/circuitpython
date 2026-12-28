// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Inspired by ports/wasm/chassis/port_step.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/port_step.h — Port lifecycle state machine.
//
// Tracks the high-level lifecycle phase (idle, code.py with its boot.py, REPL)
// and provides the per-frame entry point.  The actual VM execution is
// managed by the supervisor (Phase 4); this tracks where we are in the
// CircuitPython lifecycle so the frame function knows what to do.
//
// Design refs:
//   design/behavior/04-script-execution.md  (boot, code, REPL sequence)
//   design/behavior/05-vm-lifecycle.md      (start_mp, cleanup_after_vm)
//   design/behavior/08-acceptance-criteria.md (idle-until-user-action)
//   design/wasm-layer.md                    (Option A, frame model)

#ifndef PORT_STEP_H
#define PORT_STEP_H

#include <stdbool.h>
#include <stdint.h>

// ── Lifecycle phases ──
// These track where we are in the CircuitPython lifecycle.
// Stored in port_mem.state.phase.

// (The hosts read these numbers: they stay as they are.  3 was a phase for
// boot.py, which runs inside PHASE_CODE, before the program: SUB_BOOT_PY.)

#define PHASE_UNINIT     0  // port_memory not initialized
#define PHASE_INIT       1  // initializing (port_init, hal_init, mp_init)
#define PHASE_IDLE       2  // ready, waiting for user action
#define PHASE_CODE       4  // running code.py (and boot.py before it)
#define PHASE_REPL       5  // running REPL
#define PHASE_SAFE_MODE  6  // stopped for good by an error that nothing handled (port/main.c): a
                            // board restarts into safe mode then

// ── Sub-phases ──
// Within a lifecycle phase, track finer-grained state.
// Stored in port_mem.state.sub_phase.

// Sub-phases for PHASE_CODE (PHASE_REPL has none):
#define SUB_START_MP     0  // a fresh VM, boot.py if it's due, compile the program
#define SUB_EXECUTE      2  // VM executing (abort-resume loop)
#define SUB_CLEANUP      3  // cleanup_after_vm
#define SUB_DEEP_SLEEP   4  // code.py asked for deep sleep: waiting for an alarm
#define SUB_BOOT_PY      5  // boot.py runs first, after a power-on or a real deep sleep's wake
#define SUB_SAFE_MODE_WINDOW 7  // the start-up window before boot.py (safe mode: a reset in it enters it)
#define SUB_FLUSH_OUTPUT 6  // the program has ended: its output still queued (port/serial.c's spill) goes out first
#define SUB_AUTORELOAD_WAIT 8  // stopped by auto-reload: waiting out the delay after the last write, then a reload

// ── Frame entry point ──

// Run one frame of the lifecycle state machine.
// Returns RC_DONE, RC_YIELD or RC_ERROR.
//
// Called from the frame function (port/main.c).
// Internally dispatches based on current phase:
//   IDLE:  return DONE
//   CODE/REPL: run the lifecycle step, return YIELD if the VM is active
uint32_t port_step(void);

// ── Phase transitions ──
// Called by the supervisor or JS exports to change lifecycle phase.

// Transition to PHASE_CODE (called by Run button or auto-reload)
void port_step_start_code(void);

// Transition to PHASE_REPL (called when entering REPL)
void port_step_start_repl(void);

// Transition to PHASE_IDLE (called after script completes or Ctrl-D)
void port_step_go_idle(void);

// Soft reboot: cleanup current phase, re-enter PHASE_INIT
void port_step_soft_reboot(void);

// Get current phase
uint32_t port_step_phase(void);

// Has an error that nothing handled stopped the board (port/main.c)?  Then no phase changes.
bool wasm_board_stopped(void);

#endif // PORT_STEP_H
