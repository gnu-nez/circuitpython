// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2013, 2014 Damien P. George
// SPDX-FileCopyrightText: Based on ports/wasm/mpconfigport.h (unix port derivative)
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// Design refs:
//   design/wasm-layer.md  (Option A: adopt upstream supervisor)

#pragma once

// Options to control how MicroPython is built for this port, overriding
// defaults in py/mpconfig.h.  The file began as the Unix port's; see
// mpconfigvariant.h (and mpconfigvariant_common.h) for feature enabling.

// For size_t and ssize_t (a file compiled with WASM_NO_UNISTD gets them without unistd.h's POSIX functions: see
// mphalport.h)
#if WASM_NO_UNISTD
#include <stddef.h>
#include <sys/types.h>
#else
#include <unistd.h>
#endif

// Variant-specific definitions.
#include "mpconfigvariant.h"

struct _mp_obj_type_t;
// CIRCUITPY is FAT: a file is VfsFat's, as py/circuitpy_mpconfig.h has it (displayio.OnDiskBitmap,
// audiocore and gifio check for it).
extern const struct _mp_obj_type_t mp_type_vfs_fat_fileio;
extern const struct _mp_obj_type_t mp_type_vfs_fat_textio;
#define mp_type_fileio mp_type_vfs_fat_fileio
#define mp_type_textio mp_type_vfs_fat_textio

// micropython.RingIO is off, as on real CircuitPython boards (they build at
// the core-features ROM level, where it defaults to off).  Nothing in the
// port uses it, and py/objringio.c is written against MicroPython's ringbuf
// API, which CircuitPython's py/ringbuf.h doesn't provide.
#undef MICROPY_PY_MICROPYTHON_RINGIO
#define MICROPY_PY_MICROPYTHON_RINGIO (0)

// sys.stdin / sys.stdout / sys.stderr, as every CircuitPython board has:
// shared/runtime/sys_stdio_mphal.c's objects, which (and print()) go
// through mp_hal_stdout_tx_strn (HAL), so all output still flows through our
// routing in supervisor/micropython.c.
#undef MICROPY_PY_SYS_STDFILES
#define MICROPY_PY_SYS_STDFILES     (1)

// Platform string: a board sets the real chip's (WASM_SYS_PLATFORM in its
// mpconfigboard.h, e.g. "Atmel SAMD21", "Espressif"), which libraries such
// as adafruit_circuitplayground check; otherwise "wasi".
#undef MICROPY_PY_SYS_PLATFORM
#ifdef WASM_SYS_PLATFORM
#define MICROPY_PY_SYS_PLATFORM     WASM_SYS_PLATFORM
#else
#define MICROPY_PY_SYS_PLATFORM     "wasi"
#endif

// Console UART printf — upstream's diagnostic channel.
// On real boards this goes to a debug UART.  For us, route to stderr
// which maps to console.error in the browser (visible in DevTools,
// not in the REPL terminal).  Could be routed to a secondary UI view
// for data plots or diagnostics in the future.
int console_uart_printf(const char *fmt, ...);
#define CIRCUITPY_CONSOLE_UART_PRINTF(...) console_uart_printf(__VA_ARGS__)

// Platform compiler string for banner
#ifndef MICROPY_PLATFORM_COMPILER
#if defined(__clang__)
#define MICROPY_PLATFORM_COMPILER \
    "Clang " \
    MP_STRINGIFY(__clang_major__) "." \
    MP_STRINGIFY(__clang_minor__) "." \
    MP_STRINGIFY(__clang_patchlevel__)
#else
#define MICROPY_PLATFORM_COMPILER ""
#endif
#endif

#define CIRCUITPY_MICROPYTHON_ADVANCED (1)
// async/await, and from it asyncio, select and select.select, as CircuitPython's make chain gives them
// (py/circuitpy_mpconfig.mk: MICROPY_PY_ASYNC_AWAIT ?= $(CIRCUITPY_FULL_BUILD), MICROPY_PY_ASYNCIO ?= ASYNC_AWAIT,
// MICROPY_PY_SELECT ?= ASYNCIO; select.select: variants/mpconfigvariant_common.h).  A board whose port sets it off says
// so in its mpconfigboard.h (the CPX: ports/atmel-samd/mpconfigport.mk, MICROPY_PY_ASYNC_AWAIT ?= 0 on the SAMD21).
#ifndef MICROPY_PY_ASYNC_AWAIT
#define MICROPY_PY_ASYNC_AWAIT (1)
#endif
#ifndef MICROPY_PY_ASYNCIO
#define MICROPY_PY_ASYNCIO (MICROPY_PY_ASYNC_AWAIT)
#endif
#ifndef MICROPY_PY_SELECT
#define MICROPY_PY_SELECT (MICROPY_PY_ASYNCIO)
#endif
#define MICROPY_PY_UCTYPES (0)

#ifndef MICROPY_CONFIG_ROM_LEVEL
#define MICROPY_CONFIG_ROM_LEVEL (MICROPY_CONFIG_ROM_LEVEL_CORE_FEATURES)
#endif

// (sys.path is set as CircuitPython's main.c sets it, in port/port_step.c.)

#define MP_STATE_PORT MP_STATE_VM

// (No native emitter: the bytecode interpreter is the WebAssembly.)

// mp_int_t / mp_uint_t: defined by py/mpconfig.h since MicroPython v1.27
// (intptr_t / size_t), so the port no longer defines them.

// Cannot include <sys/types.h>, as it may lead to symbol name clashes
#if _FILE_OFFSET_BITS == 64 && !defined(__LP64__)
typedef long long mp_off_t;
#else
typedef long mp_off_t;
#endif

// We need to provide a declaration/definition of alloca()
#include <alloca.h>

// Always enable GC.
#define MICROPY_ENABLE_GC           (1)
#define MICROPY_ENABLE_SELECTIVE_COLLECT (1)

#if !(defined(MICROPY_GCREGS_SETJMP) || defined(__x86_64__) || defined(__i386__) || defined(__thumb2__) || defined(__thumb__) || defined(__arm__) || (defined(__riscv) && (__riscv_xlen == 64)))
#define MICROPY_GCREGS_SETJMP (1)
#endif

// The VFS (CIRCUITPY is its FAT filesystem), with finalisers for open files.
#define MICROPY_ENABLE_FINALISER    (1)
#define MICROPY_VFS                 (1)
// CircuitPython's flash and SD block devices are native (py/circuitpy_mpconfig.h; supervisor/shared/flash.c sets
// MP_BLOCKDEV_FLAG_NATIVE).
#define MICROPY_VFS_BLOCKDEV_NATIVE (1)

// busio.SPI's asynchronous writes (CircuitPython 11), which the SAMx5x port uses only to overlap a FourWire display's
// refresh with drawing: off, as nothing a program sees changes (py/circuitpy_mpconfig.h's default).
#ifndef CIRCUITPY_BUSIO_SPI_ASYNC
#define CIRCUITPY_BUSIO_SPI_ASYNC (0)
#endif
// A display a program makes may outlive it as supervisor.runtime.display (CircuitPython 11; every simulated board's
// port has it, the SAMD21's having no displayio).
#ifndef CIRCUITPY_PERSIST_USER_DISPLAY
#define CIRCUITPY_PERSIST_USER_DISPLAY (1)
#endif
#ifndef CIRCUITPY_BOARD_DISPLAY
#define CIRCUITPY_BOARD_DISPLAY (0)       // (the browser variant sets it from the board's pins.c)
#endif
// True if a display can outlive the VM (py/circuitpy_mpconfig.h).
#define CIRCUITPY_PERSIST_DISPLAY (CIRCUITPY_PERSIST_USER_DISPLAY || CIRCUITPY_BOARD_DISPLAY)

// The status NeoPixel's byte order (py/circuitpy_mpconfig.h's default; a board may set its own).
#ifndef MICROPY_HW_NEOPIXEL_ORDER
#define MICROPY_HW_NEOPIXEL_ORDER (STATUS_NEOPIXEL_ORDER_GRB)
#endif

// ulab as CircuitPython configures it (py/circuitpy_mpconfig.h): no complex numbers, numpy.random,
// scipy.integrate or ndarray modulo operators, which ulab's own defaults would turn on.
#define ULAB_SUPPORTS_COMPLEX (0)
#define ULAB_NUMPY_HAS_RANDOM_MODULE (0)
#define ULAB_SCIPY_HAS_INTEGRATE_MODULE (0)
#define NDARRAY_HAS_BINARY_OP_MODULO (0)
#define NDARRAY_HAS_INPLACE_MODULO (0)
// The port's own file reader (port/file_reader.c), as MicroPython lets a port have: every module
// compiled from a file passes through the logic analyzer's directive filter.
#define MICROPY_READER_VFS          (0)
#define MICROPY_HAS_FILE_READER     (1)
#define MICROPY_HELPER_LEXER_UNIX   (1)
// A FAT CIRCUITPY only, as on a board: no POSIX VFS (nor its hooks) at all.
#define MICROPY_VFS_POSIX           (0)
#define MICROPY_READER_POSIX        (0)
#define MICROPY_EPOCH_IS_1970       (1)

#ifndef MICROPY_STACKLESS
#define MICROPY_STACKLESS           (0)
#define MICROPY_STACKLESS_STRICT    (0)
#endif

// CIRCUITPY is FAT: CircuitPython's own FatFs settings and block
// size (py/circuitpy_mpconfig.h, which this port doesn't include as a whole).
#define MICROPY_FATFS_ENABLE_LFN       (1)
// exFAT cards, as CircuitPython has them in full builds (py/circuitpy_mpconfig.h: CIRCUITPY_FULL_BUILD), which every
// simulated board is; CIRCUITPY stays FAT (the supervisor allows exFAT, but FatFs picks it only for a very large drive).
#ifndef MICROPY_FATFS_EXFAT
#ifdef CIRCUITPY_FULL_BUILD
#define MICROPY_FATFS_EXFAT            (CIRCUITPY_FULL_BUILD)
#else
#define MICROPY_FATFS_EXFAT            (1)
#endif
#endif
#define MICROPY_FATFS_LFN_CODE_PAGE    437
#define MICROPY_FATFS_USE_LABEL        (1)
#define MICROPY_FATFS_RPATH            (2)
#define MICROPY_FATFS_MULTI_PARTITION  (1)
#define MICROPY_FATFS_LFN_UNICODE      2  // UTF-8
#ifndef MICROPY_FATFS_MKFS_FAT32
#define MICROPY_FATFS_MKFS_FAT32       (1)    // (the CPX's header: 0, as the SAMD21)
#endif
#define FILESYSTEM_BLOCK_SIZE          (512)
#define CIRCUITPY_FILESYSTEM_FLUSH_INTERVAL_MS 1000
#ifndef CIRCUITPY_SAVES_PARTITION_SIZE
#define CIRCUITPY_SAVES_PARTITION_SIZE 0
#endif

// As CircuitPython's (py/circuitpy_mpconfig.h; tools/audit_mpconfig.py found them differing, from MicroPython's
// defaults and its Unix port): the longest path is 96 (the board's paths are short: /lib/...); a string's hash
// is one byte (so a set of strings, or a dict of them, iterates in the board's order); and gc has no
// threshold() (CircuitPython's gc hasn't; nothing in the port used it).
#define MICROPY_ALLOC_PATH_MAX      (96)
#ifndef MICROPY_QSTR_BYTES_IN_HASH
#define MICROPY_QSTR_BYTES_IN_HASH  (1)
#endif
#ifndef MICROPY_GC_ALLOC_THRESHOLD     // (0 as a board's, no gc.threshold(); 1 only in the GC stress build, GC_STRESS=1)
#define MICROPY_GC_ALLOC_THRESHOLD  (0)
#endif
#define MICROPY_MODULE_OVERRIDE_MAIN_IMPORT (1)
#define MICROPY_PY_SYS_PATH_ARGV_DEFAULTS (0)   // (CircuitPython 1: the port sets sys.path itself; what a program sees is checked against a board's)
#define MICROPY_PY_SYS_EXECUTABLE (0)   // (0, as CircuitPython: nothing here uses it; the fidelity gate, 2026-11-23)

extern const struct _mp_print_t mp_stderr_print;
#define MICROPY_DEBUG_PRINTER (&mp_stderr_print)
#define MICROPY_ERROR_PRINTER (&mp_stderr_print)

// (random is CircuitPython's own, which seeds itself: MicroPython's MICROPY_PY_RANDOM_SEED_INIT_FUNC hook,
// here before, has nothing to seed.)

#include <stdio.h>

// ── Abort-resume protocol ──
// The frame loop halts the VM via mp_sched_vm_abort() and resumes by
// calling mp_execute_bytecode() again with the same code_state.
// Two pointer saves in HOOK_LOOP make this safe — ip/sp are written
// to code_state (on pystack, in port_mem) before the abort can fire.

// mp_hal_delay_ms is overridden (see below) to call wasm_wfe once,
// which stores the sleep deadline and sets vm_abort.  The VM dispatch
// loop then fires nlr_jump_abort at the next mp_handle_pending check.

// WFE (Wait For Event) — the VM calls this when idle (asyncio sleep,
// time.sleep via mp_event_wait_ms, blocking I/O).
void wasm_wfe(int timeout_ms);
#define MICROPY_INTERNAL_WFE(timeout_ms) wasm_wfe(timeout_ms)

// ── VM hooks ──
//
// HOOK_LOOP: saves ip/sp to code_state, then checks budget.
//   The two stores ensure code_state is always resumable if
//   nlr_jump_abort fires from mp_handle_pending.
//
// HOOK_RETURN: drains background callbacks.
//
// Frame model:
//   port_frame → drain events + callbacks (before VM)
//   VM burst   → HOOK_LOOP saves ip/sp, checks budget
//   return     → HOOK_RETURN drains callbacks
//   JS idle    → UI rendering, user input
// HOOK_LOOP saves the complete resume point of the *current* frame
// (ip, sp and the try/except stack index) and hands that frame to the
// port, which decides whether it is safe to pause here (see
// port/vm_abort.c).  exc_stack/exc_sp are locals of mp_execute_bytecode.
extern void wasm_vm_hook_loop(void *code_state);
#define MICROPY_VM_HOOK_LOOP \
    code_state->ip = ip; \
    code_state->sp = sp; \
    code_state->exc_sp_idx = MP_CODE_STATE_EXC_SP_IDX_FROM_PTR(exc_stack, exc_sp); \
    wasm_vm_hook_loop(code_state);

#ifndef WASM_DEBUGGER
#define WASM_DEBUGGER (0)
#endif

// The generic board's framebuffer display is in the build (variants/browser/mpconfigvariant.mk:
// a board without a board.c of its own).
#ifndef WASM_GENERIC_DISPLAY
#define WASM_GENERIC_DISPLAY (0)
#endif


// CircuitPython's errno numbers (ENOENT 2, not WASI's 44): MicroPython's own MP_E*, which
// the FAT drive's errors map to (extmod/vfs_fat.c).
#define MICROPY_USE_INTERNAL_ERRNO (1)

// The debugger (DEBUGGER=1 builds; port/debugger.c): before each instruction,
// while the debugger is active, save the frame as HOOK_LOOP does and ask
// whether to stop here; a stop goes through HOOK_LOOP's pause.
#if WASM_DEBUGGER
// The debugger (port/debugger.c) runs on sys.settrace: its tracer is installed from C at each
// program's start, and stops by suspending (JSPI).
#define MICROPY_PY_SYS_SETTRACE (1)
#endif

// HOOK_CALL records the call site of every Python-level call (just a few
// stores; nothing is written to code_state).  If the callee is time.sleep
// and the frame can be paused, the port pauses *at the call* and later
// resumes with the call's result (None) — see port/vm_abort.c.
#include <stdint.h>
typedef struct {
    void *code_state;       // mp_code_state_t * of the calling frame
    const void *ip;         // just past the call instruction
    void *sp;               // stack slot that receives the result; sp[0] is the callee
    uint32_t exc_sp_idx;    // try/except stack depth at the call
    uint32_t unum;          // the call's argument counts (positional in the low byte, keyword in the next)
} wasm_call_site_t;
extern wasm_call_site_t wasm_call_site;
#if WASM_CALL_HOOK_OFF
// A benchmark build only (CALL_HOOK_OFF=1, to measure the call hook's cost): no hook, so no pause inside a call.
#define MICROPY_VM_HOOK_CALL
#else
#define MICROPY_VM_HOOK_CALL \
    wasm_call_site.code_state = code_state; \
    wasm_call_site.ip = ip; \
    wasm_call_site.sp = sp; \
    wasm_call_site.exc_sp_idx = MP_CODE_STATE_EXC_SP_IDX_FROM_PTR(exc_stack, exc_sp); \
    wasm_call_site.unum = unum;
#endif

// Background callbacks: CircuitPython's own queue (supervisor/shared/background_callback.c), run
// through the port's wasm_background_run_all (port/vm_abort.c), which lets the pause code know
// that callbacks are running: a delay inside one must wait in place, never pause the program.
extern void wasm_background_run_all(void);
#define RUN_BACKGROUND_TASKS    (wasm_background_run_all())
#define MICROPY_VM_HOOK_RETURN  RUN_BACKGROUND_TASKS;

// The queue's critical sections are the port's atomic section (mpthreadport.c), which has
// nothing to do: one thread, no interrupts.
void mp_thread_begin_atomic_section(void);
void mp_thread_end_atomic_section(void);
#define CALLBACK_CRITICAL_BEGIN (mp_thread_begin_atomic_section())
#define CALLBACK_CRITICAL_END   (mp_thread_end_atomic_section())

// mp_hal_delay_ms is implemented in port/vm_abort.c (pauses a direct
// time.sleep() call, blocks otherwise); py/mphal.h declares it.  It can't be
// declared here because mp_uint_t isn't defined yet (py/mpconfig.h defines
// it after including this file, since MicroPython v1.27).

// ── Garbage collection at safe points (gccollect.c) ──
// Collections run only at frame starts and in an explicit gc.collect() called
// straight from Python; anywhere else the heap grows instead.  So pointers in
// WebAssembly locals never need to be visible to the GC, and the build needs
// no --spill-pointers pass.
#define MICROPY_GC_SPLIT_HEAP           (1)
#define MICROPY_GC_SPLIT_HEAP_AUTO      (1)
#define MICROPY_GC_MEM_FREE_WITHOUT_GROWTH (1)   // gc.mem_free(): what's free in the heap there is, not what it may grow by
#define MP_PLAT_ALLOC_HEAP(size)        port_gc_alloc_heap(size)
#define MP_PLAT_FREE_HEAP(ptr)          port_gc_free_heap(ptr)
void *port_gc_alloc_heap(size_t size);
void port_gc_free_heap(void *area);
// microcontroller.internal_memory: py/gc.c's areas in internal RAM (CIRCUITPY_INTERNAL_MEMORY, as
// py/circuitpy_mpconfig.h has them; the board's setting, the Makefile's), through gccollect.c.
#define MICROPY_GC_INTERNAL_AREAS        (CIRCUITPY_INTERNAL_MEMORY)
#define MP_PLAT_ALLOC_HEAP_INTERNAL(size) port_heap_grow_internal(size)
#define MP_PLAT_PTR_IS_INTERNAL(ptr)     port_heap_ptr_is_internal(ptr)
#include "supervisor/port_heap.h"
void port_gc_collect_explicit(void *self);
#define MICROPY_PORT_GC_COLLECT_EXPLICIT(self) port_gc_collect_explicit((void *)(self))

// ── REPL statements run across frames, as code.py (port/port_step.c) ──
// shared/runtime/pyexec.c's event-driven REPL hands each finished statement
// to wasm_repl_execute(), so time.sleep() and input() at the prompt pause
// rather than block, and Ctrl-C stops a long one.
#define MICROPY_PORT_REPL_EXECUTE(line, kind) wasm_repl_execute((line), (kind))
struct _vstr_t;
bool wasm_repl_execute(struct _vstr_t *line, int kind);

// ── How objects are stored: as on CircuitPython's 32-bit ports ──
// py/circuitpy_mpconfig.h's REPR_C: small ints and floats live in the object
// word (floats in 30 bits), so a float prints and compares exactly as on a
// SAMD21, SAMD51, RP2040, ESP32-S2 or nRF52840 board (1/3 is 0.3333333, ten
// 0.1s add up to 1.0, float(16777217) is 16777220.0).
#ifndef MICROPY_OBJ_REPR
#define MICROPY_OBJ_REPR (MICROPY_OBJ_REPR_C)
#endif

// ── CircuitPython's language settings ──
// This port began as MicroPython's Unix port and doesn't include
// py/circuitpy_mpconfig.h, so the settings that change what Python code can
// do are set here with CircuitPython's own formulas (tools/audit_mpconfig.py
// compares them).  Most depend on CIRCUITPY_FULL_BUILD, 1 on every simulated board as on the real ones
// (port/full_build.h: CircuitPython's default; the CPX's SAMD21 port turns modules off one by one instead of
// making a small build).
#include "port/full_build.h"

// The VM's memory at its start, as CircuitPython's main.c takes it from the port heap (the memory model):
// these are py/circuitpy_mpconfig.h's defaults (:482 and :489; that file isn't included here), which settings.toml
// can change on a board and here alike (port/port_step.c's vm_allocate, as main.c's _allocate_memory).
#ifndef CIRCUITPY_PYSTACK_SIZE
#define CIRCUITPY_PYSTACK_SIZE 2048
#endif
#ifndef CIRCUITPY_HEAP_START_SIZE
#define CIRCUITPY_HEAP_START_SIZE (8 * 1024)
#endif
#undef MICROPY_ERROR_REPORTING
#define MICROPY_ERROR_REPORTING (CIRCUITPY_FULL_BUILD ? MICROPY_ERROR_REPORTING_NORMAL : MICROPY_ERROR_REPORTING_TERSE)
#undef MICROPY_CPYTHON_COMPAT
#define MICROPY_CPYTHON_COMPAT (CIRCUITPY_FULL_BUILD)
// (As py/circuitpy_mpconfig.h: #ifndef, so a board's own setting wins, as a real port's does: the CPX's SAMD21 settings,
// ports/atmel-samd's.  These were #undef and redefined, which threw the board's away without a warning.)
#ifndef MICROPY_CPYTHON_EXCEPTION_CHAIN
#define MICROPY_CPYTHON_EXCEPTION_CHAIN (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_BUILTIN_METHOD_CHECK_SELF_ARG
#define MICROPY_BUILTIN_METHOD_CHECK_SELF_ARG (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_ALL_SPECIAL_METHODS
#define MICROPY_PY_ALL_SPECIAL_METHODS (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_REVERSE_SPECIAL_METHODS
#define MICROPY_PY_REVERSE_SPECIAL_METHODS (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_BUILTINS_COMPLEX
#define MICROPY_PY_BUILTINS_COMPLEX (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_BUILTINS_FROZENSET
#define MICROPY_PY_BUILTINS_FROZENSET (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_BUILTINS_NOTIMPLEMENTED
#define MICROPY_PY_BUILTINS_NOTIMPLEMENTED (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_BUILTINS_STR_CENTER
#define MICROPY_PY_BUILTINS_STR_CENTER (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_BUILTINS_STR_PARTITION
#define MICROPY_PY_BUILTINS_STR_PARTITION (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_BUILTINS_STR_SPLITLINES
#define MICROPY_PY_BUILTINS_STR_SPLITLINES (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_COLLECTIONS_DEQUE
#define MICROPY_PY_COLLECTIONS_DEQUE (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_COLLECTIONS_DEQUE_ITER
#define MICROPY_PY_COLLECTIONS_DEQUE_ITER (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_COLLECTIONS_DEQUE_SUBSCR
#define MICROPY_PY_COLLECTIONS_DEQUE_SUBSCR (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_COLLECTIONS_ORDEREDDICT
#define MICROPY_PY_COLLECTIONS_ORDEREDDICT (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_DELATTR_SETATTR
#define MICROPY_PY_DELATTR_SETATTR (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_FUNCTION_ATTRS
#define MICROPY_PY_FUNCTION_ATTRS (CIRCUITPY_FULL_BUILD)
#endif
#ifndef MICROPY_PY_DOUBLE_TYPECODE
#define MICROPY_PY_DOUBLE_TYPECODE (CIRCUITPY_FULL_BUILD ? 1 : 0)
#endif
#undef MICROPY_PY_CMATH
#define MICROPY_PY_CMATH (0)                    // CircuitPython has no cmath
#undef MICROPY_PY_STRUCT_UNSAFE_TYPECODES
#define MICROPY_PY_STRUCT_UNSAFE_TYPECODES (0)
#undef MICROPY_PY_MICROPYTHON_MEM_INFO
#define MICROPY_PY_MICROPYTHON_MEM_INFO (0)
// Built-in modules can have submodules ('from adafruit_bus_device.i2c_device
// import I2CDevice').
#ifndef MICROPY_MODULE_BUILTIN_SUBPACKAGES
#define MICROPY_MODULE_BUILTIN_SUBPACKAGES (1)
#endif
// Not matched on purpose (see tools/audit_mpconfig.py's output): the port's
// own machinery (GC, lexer, REPL, FatFs vs. the POSIX VFS, sizes).
// struct, math and random are CircuitPython's own modules (shared-bindings/struct, math, random), not
// MicroPython's: MicroPython's struct took no keyword arguments (struct.unpack_from(fmt, buf, offset=2), as
// adafruit_ntp calls it, raised TypeError); its math lacked dist and had factorial, isclose, inf, nan and tau,
// which a board hasn't; its random was seeded by a MicroPython hook, where CircuitPython's seeds itself on
// first use from os.urandom (or the uptime, on a chip with no random source, as the CPX's).
#define MICROPY_PY_STRUCT (0)
#define MICROPY_PY_MATH (0)
#define MICROPY_PY_RANDOM (0)
// zlib too: CircuitPython's (shared-bindings/zlib: decompress) where the board's firmware has it (the browser
// variant's full-build modules); MicroPython's had DecompIO, which a board hasn't.  binascii.crc32 as
// CircuitPython has it: with binascii and zlib both.
#define MICROPY_PY_ZLIB (0)
// io as CircuitPython has it (py/circuitpy_mpconfig.h): with json (a small build, as the CPX's, has neither).
#define MICROPY_PY_IO (CIRCUITPY_IO)
// hashlib: CircuitPython's own (hashlib.new("sha256" or "sha1")), where the board's firmware has it (the browser
// variant's full-build modules); MicroPython's (hashlib.sha256() only) is off.
#define MICROPY_PY_HASHLIB (0)
// mbedtls allocates through MicroPython's tracked allocations, as CircuitPython has them (circuitpy_mpconfig.h:
// with its ssl's mbedtls or hashlib's; here hashlib's).
#define MICROPY_TRACKED_ALLOC (CIRCUITPY_HASHLIB_MBEDTLS_ONLY)
// And json, re and binascii tied to their CIRCUITPY_* settings, as there (MicroPython's own defaults kept them
// on whatever the board's setting was).
#define MICROPY_PY_JSON (CIRCUITPY_JSON)
#define MICROPY_PY_RE (CIRCUITPY_RE)
#define MICROPY_PY_BINASCII (CIRCUITPY_BINASCII)
#define MICROPY_PY_BINASCII_CRC32 (CIRCUITPY_BINASCII && CIRCUITPY_ZLIB)

// sys.exit(n)'s code through pyexec, as CircuitPython sets it for every board (py/circuitpy_mpconfig.h): the REPL's
// SystemExit comes back as PYEXEC_FORCED_EXIT with the code beside it (port/port_step.c tests the flag, as before).
#define MICROPY_PYEXEC_ENABLE_EXIT_CODE_HANDLING (1)

// Any USB device class built (the shared device layer, port/usb_device_sim.c, and its hooks: port_step.c, vm_abort.c):
// one name for the condition, so a class added later can't be missed at one hook.
#define WASM_USB_DEVICE (CIRCUITPY_USB_AUDIO || CIRCUITPY_USB_VIDEO || CIRCUITPY_USB_HID || CIRCUITPY_USB_MIDI || CIRCUITPY_USB_CDC)
