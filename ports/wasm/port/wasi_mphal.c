// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/wasi_mphal.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/wasi_mphal.c — WASI platform services for the WASM port.
//
// Provides timing, random, interrupt char, and stdio mode.
// Part of the wasm layer — co-located with hal.c (same substrate,
// different contract).
//
// mp_hal_delay_ms is the port's own, in port/vm_abort.c (a time.sleep()
// pauses at the call); the supervisor's clock is port_get_raw_ticks()
// here (WASI clock_gettime).
//
// Also here:
//   - mp_hal_ticks_ms
//   - mp_hal_set_interrupt_char
//   - mp_hal_is_interrupted
//   - mp_hal_get_random
//   - mp_hal_stdio_mode_raw/orig
//
// Design refs:
//   design/wasm-layer.md                    (Option A, mp_hal_* access)
//   design/behavior/02-serial-and-stack.md  (interrupt char)
//   design/behavior/07-deviations.md        (no signals, no termios)

#include <unistd.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/time.h>
#include <fcntl.h>

#include "py/mphal.h"
#include "py/mpthread.h"
#include "py/runtime.h"
#include "port/port_memory.h"

// ── stderr printer ──
// Always goes to WASI fd 2.  Used by MICROPY_DEBUG_PRINTER.

static void stderr_print_strn(void *env, const char *str, size_t len) {
    (void)env;
    write(STDERR_FILENO, str, len);
}

const mp_print_t mp_stderr_print = {NULL, stderr_print_strn};

// ── Interrupt character ──
// On WASI, there are no POSIX signals — interrupt is delivered via
// the MEMFS rx buffer / background task path.

// The interrupt character, kept as MicroPython's shared/runtime/interrupt_char.c keeps it (CircuitPython sets it to
// Ctrl-C while a program runs): the USB keyboard workflow compares typed keys with it (supervisor/shared/usb/
// host_keyboard.c), so Ctrl-C on a USB keyboard interrupts a program, as on a board.  The page's Ctrl-C is still the
// host's cp_ctrl_c (port/ffi_exports.c): no signal handler on WASI.
int mp_interrupt_char = -1;

void mp_hal_set_interrupt_char(int c) {
    mp_interrupt_char = c;
}

bool mp_hal_is_interrupted(void) {
    return MP_STATE_THREAD(mp_pending_exception) != MP_OBJ_NULL;
}

// ── stdio mode ──
// On WASI, JS host controls the terminal — no termios.

#if MICROPY_USE_READLINE == 1
void mp_hal_stdio_mode_raw(void) {}
void mp_hal_stdio_mode_orig(void) {}
#endif

// ── Timing ──

#ifndef mp_hal_ticks_ms
mp_uint_t mp_hal_ticks_ms(void) {
    struct timespec tv;
    clock_gettime(CLOCK_MONOTONIC, &tv);
    return tv.tv_sec * 1000 + tv.tv_nsec / 1000000;
}
#endif

// (mp_hal_delay_ms is in port/vm_abort.c.)

// ── The supervisor's clock ──

// The tick count's origin: the first read after power-on (a chip reset starts it again: port/chip_reset.c).
static uint64_t power_on_subticks;
void wasm_ticks_restart(void) {
    power_on_subticks = 0;
}

// port_get_raw_ticks: return time in 1/1024-second ticks, from
// CLOCK_MONOTONIC.
uint64_t port_get_raw_ticks(uint8_t *subticks) {
    struct timespec tv;
    clock_gettime(CLOCK_MONOTONIC, &tv);
    // Convert to 1/1024-second ticks
    // A tick is 1/1024 s and a subtick 1/32 of a tick, so count in
    // 1/32768 s units.  (Counting in 1/1024 s and then shifting by 5 made
    // the supervisor clock, and time.monotonic(), run 32x too slowly.)
    uint64_t total_subticks = (uint64_t)tv.tv_sec * 32768
                            + (uint64_t)tv.tv_nsec * 32768 / 1000000000ULL;
    // Count from power-on (the first call), as a board does, rather than
    // from the host's boot: time.monotonic() starts near 0, and the 64-bit
    // tick count doesn't need truncating.
    if (power_on_subticks == 0) {
        power_on_subticks = total_subticks;
    }
    total_subticks -= power_on_subticks;
    if (subticks != NULL) {
        *subticks = (uint8_t)(total_subticks & 0x1F);  // lower 5 bits
    }
    return total_subticks >> 5;
}

// ── Random ──

// The host's random source (WASI's random_get, which the Node and the browser hosts both
// provide), through getentropy(), which takes up to 256 bytes a call.  It was /dev/random, a
// file no host has: every byte was 0, so the random module started from the same seed at each
// boot.
bool wasm_host_random(uint8_t *buf, size_t n) {
    while (n > 0) {
        size_t chunk = n > 256 ? 256 : n;
        if (getentropy(buf, chunk) != 0) {
            return false;
        }
        buf += chunk;
        n -= chunk;
    }
    return true;
}

void mp_hal_get_random(size_t n, void *buf) {
    if (!wasm_host_random(buf, n)) {
        // No random source: the time since power-on, as a board without one seeds from.
        uint64_t ticks = port_get_raw_ticks(NULL);
        for (size_t i = 0; i < n; i++) {
            ((uint8_t *)buf)[i] = (uint8_t)(ticks >> (8 * (i % 8)));
        }
    }
}
