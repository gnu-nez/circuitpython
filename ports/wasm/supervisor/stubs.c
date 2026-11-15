// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/stubs.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// supervisor/stubs.c — Functions referenced by shared code but not
// applicable to the WASM port.
//
// Every stub documents:
//   WHO calls it (upstream caller)
//   WHAT it does on real hardware
//   WHY it's a no-op here (or what it should eventually do)
//
// This is the most important file to review in the migration — it
// defines the boundary between "CircuitPython features we support"
// and "CircuitPython features we intentionally skip."
//
// Design refs:
//   design/wasm-layer.md                    (wasm layer contracts)
//   design/behavior/07-deviations.md        (documented deviations)

#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

// (No filesystem stubs: CIRCUITPY is CircuitPython's own FAT filesystem,
// supervisor/shared/filesystem.c, on a RAM flash, port/ram_flash.c.)


// ── Safe mode stubs ──
// WHO: supervisor main loop, reset handling
// WHAT: On real boards, resets into safe mode after a fault
// WHY STUB: No hardware buttons for safe mode entry.  No hardware
//   faults that would trigger safe mode.  If we ever add simulated
//   safe mode (e.g., JS-triggered), this is where it would go.
// DEVIATION: Environmental — documented in design/behavior/07-deviations.md

#include "supervisor/shared/safe_mode.h"

void reset_into_safe_mode(safe_mode_t reason) {
    (void)reason;
    // On real hardware, this resets the CPU into safe mode.
    // On WASM, we abort — this should not be reachable in normal
    // operation.  If it is, something is seriously wrong.
    abort();
}

// ── Stack stubs ──
// WHO: supervisor main loop, pyexec
// WHAT: On real boards, checks stack pointer against a limit to
//   detect stack overflow before it corrupts memory
// WHY STUB: WASM runtime manages the stack and traps on overflow.
//   We trust the runtime — no manual checking needed.
// DEVIATION: Environmental — WASM provides this guarantee.

#include "supervisor/shared/stack.h"

bool stack_ok(void) {
    return true;
}

void assert_heap_ok(void) {}

// ── board_deinit ──
// WHO: port/port_step.c (vm_restart)
// WHAT: A board with built-in devices releases them here before a restart
//   (boards/<name>/board.c: the MagTag's).  The default: nothing to release.

#include "py/mpconfig.h"

MP_WEAK void board_deinit(void) {
}

// ── Supervisor execution status ──
// WHO: supervisor/status_bar.c
// WHAT: Renders the current execution state into the status bar
// Reads from port_step_phase() (the lifecycle state machine).

#include "supervisor/shared/serial.h"
#include "port/port_step.h"

void supervisor_execution_status(void) {
    switch (port_step_phase()) {
        case PHASE_INIT:     serial_write("init");    break;
        case PHASE_IDLE:     serial_write("idle");    break;
        case PHASE_CODE:     serial_write("code.py"); break;
        case PHASE_REPL:     serial_write("REPL");    break;
        default:             serial_write("???");     break;
    }
}

// ── Autoreload stub ──
// WHO: displayio_background, supervisor main loop
// WHAT: Checks if autoreload has been triggered and is ready to execute
// WHY STUB: Running the program again when a file changes is the
//   host's to do.  The C side doesn't need to poll for it.
// TODO(Phase 4.6): implement if the supervisor lifecycle needs it

bool autoreload_ready(void) { return false; }

// ── NLR jump fail ──
// WHO: py/nlrsetjmp.c (NLR exception mechanism)
// WHAT: Called when nlr_jump has no handler — fatal error
// WHY HERE: Normally in main.c (CLI entry), but main.c isn't compiled
//   for the browser board.  Every build needs this symbol.

#include <stdio.h>

void nlr_jump_fail(void *val) {
    fprintf(stderr, "FATAL: uncaught NLR %p\n", val);
    abort();
}

// ── VfsFat stub ──
// WHO: storage module (shared-bindings/storage)
// WHAT: storage.VfsFat, the filesystem a program mounts on an SD card:
//   sd = sdcardio.SDCard(spi, cs); storage.mount(storage.VfsFat(sd), "/sd")
// HOW: The port has no FatFs, so a simulated card's files are a folder on
//   the drive (the sdcardio stand-in's _sim_root, "/.sdcard"), and VfsFat is
//   a VfsPosix over that folder: mounted at /sd, files there are the card's.
//   A block device that isn't a simulated card raises OSError(ENODEV).
// DEVIATION: no FAT on the card; formatting (mkfs) and labels aren't simulated.

