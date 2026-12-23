// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2015 Damien P. George
// SPDX-FileCopyrightText: Based on ports/wasm/mphalport.h (unix port derivative)
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// Design refs:
//   design/wasm-layer.md                     (wasm layer model, Option A)
//   design/behavior/02-serial-and-stack.md   (serial, interrupt char)
//   design/behavior/06-runtime-environments.md (Node CLI vs browser)
//   design/behavior/07-deviations.md         (no signals, no termios on WASI)
//
// This file declares the mp_hal_* functions the core includes this header
// for.  The others are the port's own files': mp_hal_delay_ms in
// port/vm_abort.c (py/mphal.h declares it), mp_hal_stdout_tx_strn and
// mp_hal_stdin_rx_chr in supervisor/micropython.c.

#pragma once

#include <errno.h>
// (usleep, below.  A file that names something of its own after a POSIX function, as shared-module/_eve/__init__.c's static
// write() does, is compiled with WASM_NO_UNISTD: on a board no mphalport.h brings unistd.h in.)
#if WASM_NO_UNISTD
#include <sys/types.h>
int usleep(useconds_t usec);
#else
#include <unistd.h>
#endif
#include <time.h>
#include <stdbool.h>

// ── Interrupt character ──
// Ctrl-C handling.  On WASI, there are no POSIX signals — the interrupt
// is delivered via the MEMFS rx buffer / background task path.
// See mp_hal_set_interrupt_char() in wasi_mphal.c.

#ifndef CHAR_CTRL_C
#define CHAR_CTRL_C (3)
#endif

void mp_hal_set_interrupt_char(int c);
bool mp_hal_is_interrupted(void);

// (MICROPY_BEGIN_ATOMIC_SECTION is CircuitPython's own, in py/circuitpy_mpconfig.h:
// common_hal_mcu_disable_interrupts, which has nothing to do here.  See mpthreadport.c.)

// ── stdio ──
// mp_hal_stdio_poll is implemented in supervisor/micropython.c (reports
// whether serial input is waiting); py/mphal.h declares it.

// Raw/cooked terminal mode.  On WASI these are no-ops (JS host controls
// the terminal).  On native builds (standard board, Linux/macOS) these
// use termios.  Implementations live in wasi_mphal.c.
void mp_hal_stdio_mode_raw(void);
void mp_hal_stdio_mode_orig(void);

// ── Readline ──
// Used by the standard (CLI) board when MICROPY_USE_READLINE == 1.
// The browser board does not use this path — JS owns readline there.
#if MICROPY_PY_BUILTINS_INPUT && MICROPY_USE_READLINE == 1

#include "py/misc.h"
#include "supervisor/shared/tick.h"   // (as the real ports' mphalport.h: supervisor_ticks_ms32 for code that relies on it, shared-module/floppyio)
#include "shared/readline/readline.h"

#define mp_hal_readline mp_hal_readline
static inline int mp_hal_readline(vstr_t *vstr, const char *p) {
    mp_hal_stdio_mode_raw();
    int ret = readline(vstr, p);
    mp_hal_stdio_mode_orig();
    return ret;
}

#endif

// ── Timing ──
// mp_hal_delay_us: short microsecond delays for hardware timing.
// These are short enough not to blow the frame budget, so nanosleep
// (which WASI provides) is fine.
//
// mp_hal_delay_ms is not defined here: it is port/vm_abort.c's, which
// pauses a time.sleep() called straight from the program (the frame
// returns to JS and a later one resumes it) and waits in place otherwise.
static inline void mp_hal_delay_us(mp_uint_t us) {
    #ifdef __wasi__
    struct timespec ts = {
        .tv_sec = us / 1000000,
        .tv_nsec = (us % 1000000) * 1000
    };
    nanosleep(&ts, NULL);
    #else
    usleep(us);
    #endif
}

#define mp_hal_ticks_cpu() 0

// ── Syscall retry ──
// PEP 475: retry syscalls interrupted by signals (EINTR).
// GIL macros expand to no-ops on our single-threaded port, but the
// EINTR retry is still useful for WASI syscalls.
#define MP_HAL_RETRY_SYSCALL(ret, syscall, raise) { \
        for (;;) { \
            MP_THREAD_GIL_EXIT(); \
            ret = syscall; \
            MP_THREAD_GIL_ENTER(); \
            if (ret == -1) { \
                int err = errno; \
                if (err == EINTR) { \
                    mp_handle_pending(true); \
                    continue; \
                } \
                raise; \
            } \
            break; \
        } \
}

#define RAISE_ERRNO(err_flag, error_val) \
    { if (err_flag == -1) \
      { mp_raise_OSError(error_val); } }

// ── Random ──
// Implementation in wasi_mphal.c (reads /dev/random via WASI).
void mp_hal_get_random(size_t n, void *buf);
