/*
 * This file is part of the MicroPython project, http://micropython.org/
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2022 Jim Mussared
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

// This file enables and configures features common to all variants.

// No signals here: Ctrl-C is scheduled into the VM (the host's cp_ctrl_c).
#define MICROPY_ASYNC_KBD_INTR         (0)

// As CircuitPython sets them (py/circuitpy_mpconfig.h), where MicroPython's defaults (its extra-features level) would
// differ: no debugging printers (nothing calls them: the port's first commit enabled them, unused); the parser's first
// chunk of 16 bytes (MicroPython 128: the heap is used as on a board); neither the triple-tuple assignment nor the
// mpz bitwise optimisation (the same results, the same code and memory as a board's).
#define MICROPY_DEBUG_PRINTERS         (0)
#define MICROPY_ALLOC_PARSE_CHUNK_INIT (16)
#define MICROPY_COMP_TRIPLE_TUPLE_ASSIGN (0)
#define MICROPY_OPT_MPZ_BITWISE        (0)

// Floats: single precision, as every CircuitPython port has it
// (py/circuitpy_mpconfig.h), so the generic board shows what a board would
// (0.1 + 0.2 prints 0.3, float(16777217) is 16777216.0, time.monotonic()
// loses its milliseconds after a few days).  DECISIONS.md Q4.
#ifndef MICROPY_FLOAT_IMPL
#define MICROPY_FLOAT_IMPL             (MICROPY_FLOAT_IMPL_FLOAT)
#endif

// Don't use native _Float16 because it increases code size by a lot.
#ifndef MICROPY_FLOAT_USE_NATIVE_FLT16
#define MICROPY_FLOAT_USE_NATIVE_FLT16 (0)
#endif

// Enable arbitrary precision long-int by default.
#ifndef MICROPY_LONGINT_IMPL
#define MICROPY_LONGINT_IMPL           (MICROPY_LONGINT_IMPL_MPZ)
#endif

// Enable use of C libraries that need read/write/lseek/fsync, e.g. axtls.
#define MICROPY_STREAMS_POSIX_API      (1)

// REPL conveniences.
#define MICROPY_REPL_EMACS_WORDS_MOVE  (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)
#define MICROPY_REPL_EMACS_EXTRA_WORDS_MOVE (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)
#ifndef MICROPY_READLINE_HISTORY_SIZE
#define MICROPY_READLINE_HISTORY_SIZE  (8)    // (8, MicroPython's default (py/mpconfig.h), which CircuitPython keeps: 50 was a unix port's)
#endif

// (random is CircuitPython's own, seeded on first use from os.urandom: shared-module/random.)

// Allow exception details in low-memory conditions.
#define MICROPY_ENABLE_EMERGENCY_EXCEPTION_BUF (1)
#define MICROPY_EMERGENCY_EXCEPTION_BUF_SIZE (256)

// Allow loading of .mpy files.
#define MICROPY_PERSISTENT_CODE_LOAD   (1)

// Memory accounting as CircuitPython's (py/mpconfig.h's defaults, which circuitpy_mpconfig.h keeps): both
// were on here, from MicroPython's webassembly port ("extra memory debugging"), which made m_free take a
// size (CircuitPython's lvfontio, written for the one-argument form, didn't build) and gave the
// micropython module mem_total, mem_current and mem_peak, which a board hasn't.
#define MICROPY_MALLOC_USES_ALLOCATED_SIZE (0)
#define MICROPY_MEM_STATS              (0)

// Enable a small performance boost for the VM.
#define MICROPY_OPT_COMPUTED_GOTO      (1)

// Return number of collected objects from gc.collect().
#define MICROPY_PY_GC_COLLECT_RETVAL   (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)

// Enable detailed error messages and warnings.
#define MICROPY_ERROR_REPORTING     (MICROPY_ERROR_REPORTING_DETAILED)
#define MICROPY_WARNINGS               (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)
#define MICROPY_PY_STR_BYTES_CMP_WARN  (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)

// Configure the "sys" module with features not usually enabled on bare-metal.
#define MICROPY_PY_SYS_ATEXIT          (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)
#define MICROPY_PY_SYS_EXC_INFO        (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)

// The "os" module: CircuitPython's own (shared-bindings/os, CIRCUITPY_OS), as on a board:
// os.getenv() reads settings.toml, os.uname() names the chip (MICROPY_HW_MCU_NAME), and there's
// no os.ilistdir, putenv, unsetenv, system or errno, which a board's os doesn't have either.
// MicroPython's (extmod/modos.c) is off.
#define MICROPY_PY_OS                  (0)

// Time module: use CircuitPython's shared-bindings/time (not extmod/modtime.c).
// The extmod version conflicts with CircuitPython's MP_REGISTER_MODULE for time.
#define MICROPY_PY_TIME                (0)
// CircuitPython's time module uses common_hal_time_* from shared-module/time.
#define CIRCUITPY_TIME                 (1)

// select.select() as CircuitPython has it: with select (py/circuitpy_mpconfig.mk: MICROPY_PY_SELECT_SELECT ?=
// $(MICROPY_PY_SELECT), on every full build).  No POSIX optimisations (WASI's poll constants don't match
// MP_STREAM_POLL_*): modselect.c's generic path serves.  (The port's first commit turned select.select off, a desktop
// port's setting; the fidelity gate didn't compare make-set settings then.)
#define MICROPY_PY_SELECT_POSIX_OPTIMISATIONS (0)
#define MICROPY_PY_SELECT_SELECT       (MICROPY_PY_SELECT)

// Enable the "websocket" module.
#define MICROPY_PY_WEBSOCKET           (0)   // (0, as CircuitPython: a MicroPython unix port's setting; the fidelity gate, 2026-11-23)

#define MICROPY_VFS_ROM                (1)
#define MICROPY_VFS_ROM_IOCTL          (0)

// What CircuitPython sets explicitly (py/circuitpy_mpconfig.h, the real ports' headers), which at MicroPython's
// extra features this port had by default and at the core features (CircuitPython's level, variants/standard) hasn't:
// the values every real board here has (tools/real_mpconfig.py over the ten, 2026-11-23); PY_BUILTINS_POW3 is off on the
// CPX (its mpconfigboard.h, force-included first, says so).
// (Not MICROPY_PY_BUILTINS_CODE or _STR_UNICODE_CHECK: MicroPython derives them, from SYS_SETTRACE and STR_UNICODE,
// to the boards' values; fixed here they broke the debug variants' settrace, which needs full code objects.)
#ifndef MICROPY_CAN_OVERRIDE_BUILTINS
#define MICROPY_CAN_OVERRIDE_BUILTINS (1)
#endif
#ifndef MICROPY_COMP_MODULE_CONST
#define MICROPY_COMP_MODULE_CONST (1)
#endif
#ifndef MICROPY_ENABLE_SOURCE_LINE
#define MICROPY_ENABLE_SOURCE_LINE (1)
#endif
#ifndef MICROPY_HELPER_REPL
#define MICROPY_HELPER_REPL (1)
#endif
#ifndef MICROPY_KBD_EXCEPTION
#define MICROPY_KBD_EXCEPTION (1)
#endif
#ifndef MICROPY_MODULE_BUILTIN_INIT
#define MICROPY_MODULE_BUILTIN_INIT (1)
#endif
#ifndef MICROPY_OPT_LOAD_ATTR_FAST_PATH
#define MICROPY_OPT_LOAD_ATTR_FAST_PATH (1)
#endif
#ifndef MICROPY_OPT_MAP_LOOKUP_CACHE
#define MICROPY_OPT_MAP_LOOKUP_CACHE (1)
#endif
#ifndef MICROPY_PY_ARRAY_SLICE_ASSIGN
#define MICROPY_PY_ARRAY_SLICE_ASSIGN (1)
#endif
#ifndef MICROPY_PY_BUILTINS_BYTES_HEX
#define MICROPY_PY_BUILTINS_BYTES_HEX (1)
#endif
#ifndef MICROPY_PY_BUILTINS_COMPILE
#define MICROPY_PY_BUILTINS_COMPILE (1)
#endif
#ifndef MICROPY_PY_BUILTINS_HELP
#define MICROPY_PY_BUILTINS_HELP (1)
#endif
#ifndef MICROPY_PY_BUILTINS_HELP_MODULES
#define MICROPY_PY_BUILTINS_HELP_MODULES (1)
#endif
#ifndef MICROPY_PY_BUILTINS_INPUT
#define MICROPY_PY_BUILTINS_INPUT (1)
#endif
#ifndef MICROPY_PY_BUILTINS_MEMORYVIEW
#define MICROPY_PY_BUILTINS_MEMORYVIEW (1)
#endif
#ifndef MICROPY_PY_BUILTINS_POW3
#define MICROPY_PY_BUILTINS_POW3 (1)
#endif
#ifndef MICROPY_PY_BUILTINS_ROUND_INT
#define MICROPY_PY_BUILTINS_ROUND_INT (1)
#endif
#ifndef MICROPY_PY_BUILTINS_SLICE_ATTRS
#define MICROPY_PY_BUILTINS_SLICE_ATTRS (1)
#endif
#ifndef MICROPY_PY_BUILTINS_SLICE_INDICES
#define MICROPY_PY_BUILTINS_SLICE_INDICES (1)
#endif
#ifndef MICROPY_PY_BUILTINS_STR_UNICODE
#define MICROPY_PY_BUILTINS_STR_UNICODE (1)
#endif
#ifndef MICROPY_PY_DESCRIPTORS
#define MICROPY_PY_DESCRIPTORS (1)
#endif
#ifndef MICROPY_PY_ERRNO
#define MICROPY_PY_ERRNO (1)
#endif
#ifndef MICROPY_PY_FSTRINGS
#define MICROPY_PY_FSTRINGS (1)
#endif
#ifndef MICROPY_PY_SYS_MAXSIZE
#define MICROPY_PY_SYS_MAXSIZE (1)
#endif
#ifndef MICROPY_REPL_AUTO_INDENT
#define MICROPY_REPL_AUTO_INDENT (1)
#endif
#ifndef MICROPY_STACK_CHECK
#define MICROPY_STACK_CHECK (1)
#endif
#ifndef MICROPY_STREAMS_NON_BLOCK
#define MICROPY_STREAMS_NON_BLOCK (1)
#endif
