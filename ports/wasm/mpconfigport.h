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
// defaults in py/mpconfig.h. This file is mostly about configuring the
// features to work on Unix-like systems, see mpconfigvariant.h (and
// mpconfigvariant_common.h) for feature enabling.

// For size_t and ssize_t
#include <unistd.h>

// Variant-specific definitions.
#include "mpconfigvariant.h"

// ── WASI overrides ──
// The variant header (via mpconfigvariant_common.h) enables features
// that don't work on WASI. Override them here after the include.
#ifdef __wasi__
// No POSIX signals — interrupt via MEMFS rx buffer
#undef MICROPY_ASYNC_KBD_INTR
#define MICROPY_ASYNC_KBD_INTR      (0)

// WASI poll constants don't match MP_STREAM_POLL_* values
#undef MICROPY_PY_SELECT_POSIX_OPTIMISATIONS
#define MICROPY_PY_SELECT_POSIX_OPTIMISATIONS (0)

// No os.system() on WASI
#undef MICROPY_PY_OS_SYSTEM
#define MICROPY_PY_OS_SYSTEM        (0)

// Shared modules written for FAT (displayio.OnDiskBitmap) accept only
// FatFs file objects; here files come from the POSIX VFS, whose binary file
// objects have a compatible layout.  See supervisor/fatfs_posix.c.
struct _mp_obj_type_t;
#if WASM_FAT_DRIVE
// A FAT CIRCUITPY: a file is VfsFat's, as py/circuitpy_mpconfig.h has it (displayio.OnDiskBitmap,
// audiocore and gifio check for it).
extern const struct _mp_obj_type_t mp_type_vfs_fat_fileio;
extern const struct _mp_obj_type_t mp_type_vfs_fat_textio;
#define mp_type_fileio mp_type_vfs_fat_fileio
#define mp_type_textio mp_type_vfs_fat_textio
#else
extern const struct _mp_obj_type_t mp_type_vfs_posix_fileio;
#define mp_type_fileio mp_type_vfs_posix_fileio
#endif

// micropython.RingIO is off, as on real CircuitPython boards (they build at
// the core-features ROM level, where it defaults to off).  Nothing in the
// port uses it, and py/objringio.c is written against MicroPython's ringbuf
// API, which CircuitPython's py/ringbuf.h doesn't provide.
#undef MICROPY_PY_MICROPYTHON_RINGIO
#define MICROPY_PY_MICROPYTHON_RINGIO (0)

// sys.stdin / sys.stdout / sys.stderr, as every CircuitPython board has:
// shared/runtime/sys_stdio_mphal.c's objects, which (and print()) go
// through mp_hal_stdout_tx_strn (HAL), so all output still flows through our
// routing in supervisor/micropython.c.  (The POSIX VFS's own stdio objects are
// renamed out of the way in the Makefile.)
#undef MICROPY_PY_SYS_STDFILES
#define MICROPY_PY_SYS_STDFILES     (1)

// No /dev/mem on WASI
#undef MICROPY_PLAT_DEV_MEM
#define MICROPY_PLAT_DEV_MEM        (0)

// Platform string: a board sets the real chip's (WASM_SYS_PLATFORM in its
// mpconfigboard.h, e.g. "Atmel SAMD21", "Espressif"), which libraries such
// as adafruit_circuitplayground check; otherwise "wasi".
#undef MICROPY_PY_SYS_PLATFORM
#ifdef WASM_SYS_PLATFORM
#define MICROPY_PY_SYS_PLATFORM     WASM_SYS_PLATFORM
#else
#define MICROPY_PY_SYS_PLATFORM     "wasi"
#endif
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
#define MICROPY_PY_ASYNC_AWAIT (1)
#define MICROPY_PY_UCTYPES (0)

#ifndef MICROPY_CONFIG_ROM_LEVEL
#define MICROPY_CONFIG_ROM_LEVEL (MICROPY_CONFIG_ROM_LEVEL_CORE_FEATURES)
#endif

#ifndef MICROPY_PY_SYS_PLATFORM
#if defined(__APPLE__) && defined(__MACH__)
    #define MICROPY_PY_SYS_PLATFORM  "darwin"
#else
    #define MICROPY_PY_SYS_PLATFORM  "linux"
#endif
#endif

#ifndef MICROPY_PY_SYS_PATH_DEFAULT
#ifdef __wasi__
#define MICROPY_PY_SYS_PATH_DEFAULT ".frozen"
#else
#define MICROPY_PY_SYS_PATH_DEFAULT ".frozen:~/.micropython/lib:/usr/lib/micropython"
#endif
#endif

#define MP_STATE_PORT MP_STATE_VM

// Configure which emitter to use for this target.
// WASM has no native emitters — bytecode interpreter IS wasm.
#if !defined(__wasm__)
#if !defined(MICROPY_EMIT_X64) && defined(__x86_64__)
    #define MICROPY_EMIT_X64        (1)
#endif
#if !defined(MICROPY_EMIT_X86) && defined(__i386__)
    #define MICROPY_EMIT_X86        (1)
#endif
#if !defined(MICROPY_EMIT_THUMB) && defined(__thumb2__)
    #define MICROPY_EMIT_THUMB      (1)
    #define MICROPY_MAKE_POINTER_CALLABLE(p) ((void *)((mp_uint_t)(p) | 1))
#endif
#if !defined(MICROPY_EMIT_ARM) && defined(__arm__) && !defined(__thumb2__)
    #define MICROPY_EMIT_ARM        (1)
#endif
#endif

// mp_int_t / mp_uint_t: defined by py/mpconfig.h since MicroPython v1.27
// (intptr_t / size_t), so the port no longer defines them.

// Cannot include <sys/types.h>, as it may lead to symbol name clashes
#if _FILE_OFFSET_BITS == 64 && !defined(__LP64__)
typedef long long mp_off_t;
#else
typedef long mp_off_t;
#endif

// We need to provide a declaration/definition of alloca()
#if !defined(MICROPY_NO_ALLOCA) || MICROPY_NO_ALLOCA == 0
#if defined(__FreeBSD__) || defined(__NetBSD__)
#include <stdlib.h>
#else
#include <alloca.h>
#endif
#endif

// Always enable GC.
#define MICROPY_ENABLE_GC           (1)
#define MICROPY_ENABLE_SELECTIVE_COLLECT (1)

#if !(defined(MICROPY_GCREGS_SETJMP) || defined(__x86_64__) || defined(__i386__) || defined(__thumb2__) || defined(__thumb__) || defined(__arm__) || (defined(__riscv) && (__riscv_xlen == 64)))
#define MICROPY_GCREGS_SETJMP (1)
#endif

// Enable the VFS, and enable the posix "filesystem".
#define MICROPY_ENABLE_FINALISER    (1)
#define MICROPY_VFS                 (1)
#define MICROPY_READER_VFS          (1)
#define MICROPY_HELPER_LEXER_UNIX   (1)
#if WASM_FAT_DRIVE
// A FAT CIRCUITPY only, as on a board: no POSIX VFS (nor its hooks) at all.
#define MICROPY_VFS_POSIX           (0)
#define MICROPY_READER_POSIX        (0)
#else
#define MICROPY_VFS_POSIX           (1)
#define MICROPY_READER_POSIX        (1)
#endif
#ifndef MICROPY_TRACKED_ALLOC
#define MICROPY_TRACKED_ALLOC       (MICROPY_PY_FFI || MICROPY_BLUETOOTH_BTSTACK)
#endif

#define MICROPY_EPOCH_IS_1970       (1)
#define MICROPY_SELECT_REMAINING_TIME (1)

#ifndef MICROPY_STACKLESS
#define MICROPY_STACKLESS           (0)
#define MICROPY_STACKLESS_STRICT    (0)
#endif

// Implementation of the machine module.
#ifdef __wasi__
#define MICROPY_PY_MACHINE_INCLUDEFILE "ports/wasm-tmp/modmachine.c"
#define MICROPY_MACHINE_MEM_GET_READ_ADDR   mod_machine_mem_get_addr
#define MICROPY_MACHINE_MEM_GET_WRITE_ADDR  mod_machine_mem_get_addr
#endif

#if WASM_FAT_DRIVE
// A FAT CIRCUITPY (the WASM_FAT_DRIVE experiment): CircuitPython's own FatFs settings and block
// size (py/circuitpy_mpconfig.h, which this port doesn't include as a whole).
#define MICROPY_FATFS_ENABLE_LFN       (1)
#define MICROPY_FATFS_LFN_CODE_PAGE    437
#define MICROPY_FATFS_USE_LABEL        (1)
#define MICROPY_FATFS_RPATH            (2)
#define MICROPY_FATFS_MULTI_PARTITION  (1)
#define MICROPY_FATFS_LFN_UNICODE      2  // UTF-8
#define MICROPY_FATFS_MKFS_FAT32       (1)
#define FILESYSTEM_BLOCK_SIZE          (512)
#define CIRCUITPY_FILESYSTEM_FLUSH_INTERVAL_MS 1000
#define CIRCUITPY_SAVES_PARTITION_SIZE 0
#else
#define MICROPY_FATFS_ENABLE_LFN       (1)
#define MICROPY_FATFS_RPATH            (2)
#define MICROPY_FATFS_MAX_SS           (4096)
#define MICROPY_FATFS_LFN_CODE_PAGE    437
#define MICROPY_FATFS_MKFS_FAT32       (1)
#define MICROPY_FATFS_USE_LABEL (1)
#endif

#define MICROPY_ALLOC_PATH_MAX      (PATH_MAX)
#define MICROPY_MODULE_OVERRIDE_MAIN_IMPORT (1)
#define MICROPY_PY_SYS_PATH_ARGV_DEFAULTS (0)
#define MICROPY_PY_SYS_EXECUTABLE (1)

extern const struct _mp_print_t mp_stderr_print;
#define MICROPY_DEBUG_PRINTER (&mp_stderr_print)
#define MICROPY_ERROR_PRINTER (&mp_stderr_print)

// Random seed init
#ifdef MICROPY_PY_RANDOM_SEED_INIT_FUNC
#include <stddef.h>
void mp_hal_get_random(size_t n, void *buf);
static inline unsigned long mp_random_seed_init(void) {
    unsigned long r;
    mp_hal_get_random(sizeof(r), &r);
    return r;
}
#endif

#ifndef _DIRENT_HAVE_D_TYPE
#define _DIRENT_HAVE_D_TYPE (1)
#endif
#ifndef _DIRENT_HAVE_D_INO
#define _DIRENT_HAVE_D_INO (1)
#endif

#ifndef __APPLE__
#include <stdio.h>
#endif

// Configure the implementation of machine.idle().
#ifdef __wasi__
#define MICROPY_UNIX_MACHINE_IDLE
#else
#include <sched.h>
#define MICROPY_UNIX_MACHINE_IDLE sched_yield();
#endif

#ifndef MICROPY_PY_BLUETOOTH_ENABLE_CENTRAL_MODE
#define MICROPY_PY_BLUETOOTH_ENABLE_CENTRAL_MODE (1)
#endif

#ifndef MICROPY_PY_BLUETOOTH_ENABLE_L2CAP_CHANNELS
#define MICROPY_PY_BLUETOOTH_ENABLE_L2CAP_CHANNELS (MICROPY_BLUETOOTH_NIMBLE)
#endif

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


// CircuitPython's errno numbers (ENOENT 2, not WASI's 44): MP_E* are
// MicroPython's own, and errors from libc are translated (port/errno_map.c).
#define MICROPY_USE_INTERNAL_ERRNO (1)
extern int wasm_errno_from_libc(int e);
#define MICROPY_VFS_POSIX_ERRNO(e) wasm_errno_from_libc(e)

// CIRCUITPY is FAT, which ignores case: a path that doesn't exist as written
// is matched case-insensitively against what's there (port/path_case.c).
extern const char *wasm_path_case(const char *path);
#define MICROPY_VFS_POSIX_PATH_FIXUP(path) wasm_path_case(path)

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
} wasm_call_site_t;
extern wasm_call_site_t wasm_call_site;
#define MICROPY_VM_HOOK_CALL \
    wasm_call_site.code_state = code_state; \
    wasm_call_site.ip = ip; \
    wasm_call_site.sp = sp; \
    wasm_call_site.exc_sp_idx = MP_CODE_STATE_EXC_SP_IDX_FROM_PTR(exc_stack, exc_sp);

extern void background_callback_run_all(void);
#define RUN_BACKGROUND_TASKS    (background_callback_run_all())
#define MICROPY_VM_HOOK_RETURN  RUN_BACKGROUND_TASKS;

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
// 0.1s add up to 1.0, float(16777217) is 16777220.0).  DECISIONS.md Q4.
#ifndef MICROPY_OBJ_REPR
#define MICROPY_OBJ_REPR (MICROPY_OBJ_REPR_C)
#endif

// ── CircuitPython's language settings ──
// This port began as MicroPython's Unix port and doesn't include
// py/circuitpy_mpconfig.h, so the settings that change what Python code can
// do are set here with CircuitPython's own formulas (tools/audit_mpconfig.py
// compares them).  Most depend on CIRCUITPY_FULL_BUILD: 1 for boards such as
// the MagTag, 0 for small builds such as the Circuit Playground Express (its
// mpconfigboard.h), where str.center(), OrderedDict, complex numbers,
// exception chaining and more don't exist, as on the real board.
#ifndef CIRCUITPY_FULL_BUILD
#define CIRCUITPY_FULL_BUILD (1)
#endif
#undef MICROPY_ERROR_REPORTING
#define MICROPY_ERROR_REPORTING (CIRCUITPY_FULL_BUILD ? MICROPY_ERROR_REPORTING_NORMAL : MICROPY_ERROR_REPORTING_TERSE)
#undef MICROPY_CPYTHON_COMPAT
#define MICROPY_CPYTHON_COMPAT (CIRCUITPY_FULL_BUILD)
#undef MICROPY_CPYTHON_EXCEPTION_CHAIN
#define MICROPY_CPYTHON_EXCEPTION_CHAIN (CIRCUITPY_FULL_BUILD)
#undef MICROPY_BUILTIN_METHOD_CHECK_SELF_ARG
#define MICROPY_BUILTIN_METHOD_CHECK_SELF_ARG (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_ALL_SPECIAL_METHODS
#define MICROPY_PY_ALL_SPECIAL_METHODS (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_REVERSE_SPECIAL_METHODS
#define MICROPY_PY_REVERSE_SPECIAL_METHODS (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_BUILTINS_COMPLEX
#define MICROPY_PY_BUILTINS_COMPLEX (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_BUILTINS_FROZENSET
#define MICROPY_PY_BUILTINS_FROZENSET (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_BUILTINS_NOTIMPLEMENTED
#define MICROPY_PY_BUILTINS_NOTIMPLEMENTED (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_BUILTINS_STR_CENTER
#define MICROPY_PY_BUILTINS_STR_CENTER (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_BUILTINS_STR_PARTITION
#define MICROPY_PY_BUILTINS_STR_PARTITION (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_BUILTINS_STR_SPLITLINES
#define MICROPY_PY_BUILTINS_STR_SPLITLINES (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_COLLECTIONS_DEQUE
#define MICROPY_PY_COLLECTIONS_DEQUE (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_COLLECTIONS_DEQUE_ITER
#define MICROPY_PY_COLLECTIONS_DEQUE_ITER (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_COLLECTIONS_DEQUE_SUBSCR
#define MICROPY_PY_COLLECTIONS_DEQUE_SUBSCR (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_COLLECTIONS_ORDEREDDICT
#define MICROPY_PY_COLLECTIONS_ORDEREDDICT (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_DELATTR_SETATTR
#define MICROPY_PY_DELATTR_SETATTR (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_FUNCTION_ATTRS
#define MICROPY_PY_FUNCTION_ATTRS (CIRCUITPY_FULL_BUILD)
#undef MICROPY_PY_DOUBLE_TYPECODE
#define MICROPY_PY_DOUBLE_TYPECODE (CIRCUITPY_FULL_BUILD ? 1 : 0)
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
// own machinery (GC, lexer, REPL, FatFs vs. the POSIX VFS, sizes), and
// math/random/struct, which CircuitPython builds as its own modules
// (CIRCUITPY_MATH etc.) while this port uses MicroPython's (so
// MICROPY_PY_RANDOM_EXTRA_FUNCS stays on for randint() and friends).
