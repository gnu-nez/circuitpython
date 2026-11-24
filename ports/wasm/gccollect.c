// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// gccollect.c — garbage collection at safe points.
//
// MicroPython's GC finds live objects by scanning memory conservatively, but
// clang keeps many pointers in WebAssembly locals, which aren't in linear
// memory: an object referenced only from a local could be freed while still
// in use (sim_tests/t17_gc_pressure.py).  Rather than copy every pointer
// local to the C stack around every call (binaryen's --spill-pointers, which
// costs a third to nearly half of the speed), collections run only where no C
// code holds objects in its locals:
//   - at the start of each frame (port_gc_safe_point, port/main.c): the VM
//     has unwound to JavaScript, so the C stack is empty and every live object
//     is reachable from the VM's state, the Python stacks and the root
//     pointers, all in linear memory;
//   - an explicit gc.collect() called straight from Python on the main chain
//     (no C in between), which collects at once, so gc.mem_free() after it
//     is right.
// Anywhere else gc_collect() only asks for one at the next safe point, and an
// allocation that finds the heap full grows it instead (MICROPY_GC_SPLIT_HEAP
// _AUTO: a new heap area, doubling the total), up to PORT_GC_GROWTH_MAX.  The
// heap areas stay; the next collection frees what's in them.
//
// What that costs: one call that runs Python from C for a long time (a
// generator under sum(), sorted() with a key function) has no safe point in
// it, so its garbage isn't collected until it returns, and with enough of it
// the heap reaches its limit: MemoryError, where a board would have collected
// (review finding R23).  The console then says so, once (port_gc_safe_point).
//
// The way round: make SPILL_POINTERS=1.  wasm-opt's --spill-pointers copies
// every pointer local to the C stack around every call, where a scan sees it,
// and with WASM_GC_COLLECT_ANYWHERE the collector then runs wherever it is
// asked, scanning the whole C stack, as on a board.  Bytecode then takes 1.5
// to 1.9 times as long (sim_tests/bench.py), and far longer while the heap is
// nearly full of live objects (a collection at every few allocations, as on
// a board with a full heap); the file is about one and a half times the size.

#if CIRCUITPY_ATEXIT
#include "shared-module/atexit/__init__.h"
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include "py/mpstate.h"
#include "py/gc.h"
#include "py/obj.h"
#include "py/mpprint.h"

#include "shared/runtime/gchelper.h"
#include "supervisor/background_callback.h"

#if CIRCUITPY_ALARM
#include "shared-bindings/alarm/__init__.h"
#endif
#if CIRCUITPY_DISPLAYIO
#include "shared-module/displayio/__init__.h"
#endif

#if MICROPY_ENABLE_GC

#ifndef PORT_GC_GROWTH_MAX
#define PORT_GC_GROWTH_MAX (256u * 1024u * 1024u)   // the most the heap may grow by (beyond port_mem's)
#endif

#ifndef WASM_GC_COLLECT_ANYWHERE
#define WASM_GC_COLLECT_ANYWHERE (0)                // 1 in the SPILL_POINTERS=1 build (Makefile)
#endif

bool wasm_vm_called_from_python(mp_obj_t callee);   // port/vm_abort.c

static bool gc_pending;
static size_t gc_grown;              // bytes of heap areas added
static bool limit_reached;           // the heap could grow no further, since the last collection
static bool limit_noted;             // the console has said so, in this VM

// scan_stack: also scan the C stack (an explicit gc.collect(), with the VM's
// frames under it), up to its top (the linker's __stack_high, port/port_step.c core_init).
// At a frame's start there's nothing on it to scan.
static void collect_now(bool scan_stack) {
    gc_pending = false;
    gc_collect_start();
    #if WASM_GC_COLLECT_ANYWHERE
    // Every pointer local of every C frame is on the C stack (--spill-pointers): scan all of
    // it, from here to its top (the linker's __stack_high), whoever called.
    {
        extern char __stack_high;
        volatile uintptr_t here = 0;
        (void)scan_stack;
        uintptr_t sp = (uintptr_t)&here & ~(uintptr_t)(sizeof(void *) - 1);
        gc_collect_root((void **)sp, ((uintptr_t)&__stack_high - sp) / sizeof(void *));
    }
    #else
    if (scan_stack) {
        volatile char here = 0;
        if ((const char *)&here < (const char *)MP_STATE_THREAD(stack_top)) {
            gc_helper_collect_regs_and_stack();
        }
    }
    #endif
    // What only static memory refers to, as CircuitPython's own gc_collect marks it (main.c).
    // The collector scans the VM's roots, not the displays: a root group, a framebuffer, a bus's
    // SPI object or an e-paper display's sequences that the program kept no name for would be
    // freed while the display went on using them.
    background_callback_gc_collect();   // a queued callback's data
    #if CIRCUITPY_USB_HID
    extern void usb_hid_gc_collect(void);
    usb_hid_gc_collect();               // usb_hid's devices (main.c's gc_collect)
    #endif
    #if CIRCUITPY_ATEXIT
    atexit_gc_collect();                // the functions registered with atexit
    #endif
    #if CIRCUITPY_ALARM
    common_hal_alarm_gc_collect();
    #endif
    #if CIRCUITPY_DISPLAYIO
    displayio_gc_collect();
    #endif
    gc_collect_end();
}

// Called from anywhere (the allocator when the heap is full, an import's
// clean-up): only asks for a collection at the next safe point.
void gc_collect(void) {
    #if WASM_GC_COLLECT_ANYWHERE
    collect_now(true);
    #else
    gc_pending = true;
    #endif
}

// The start of a frame: the C stack is empty.
void port_gc_safe_point(void) {
    if (!gc_pending) {
        return;
    }
    collect_now(false);
    if (limit_reached) {
        limit_reached = false;
        // The heap had grown to its limit, and now that a collection could run, most of it
        // was garbage: it was filled inside one call that runs Python from C, where the
        // simulator can't collect and a board can.  Say so, once, so the MemoryError (if the
        // program didn't get by) isn't taken for the program's own.
        gc_info_t info;
        gc_info(&info);
        if (!limit_noted && info.used < info.total / 2) {
            limit_noted = true;
            mp_printf(&mp_plat_print, "\n[sim] The heap reached the simulator's limit (%d MB) inside one call that runs "
                "Python from C (sum(), sorted(), tuple() and the like, over a generator or with a key "
                "function). The simulator collects garbage only between such calls, so it couldn't "
                "there; a board would have, and gone on. A build made with SPILL_POINTERS=1 collects "
                "anywhere (and runs more slowly).\n", (int)(PORT_GC_GROWTH_MAX / (1024u * 1024u)));
        }
    }
}

// A new VM (port/port_step.c's core_init, after gc_init).
void port_gc_vm_started(void) {
    gc_pending = false;
    limit_reached = false;
    limit_noted = false;
}

// gc.collect() (py/modgc.c's MICROPY_PORT_GC_COLLECT_EXPLICIT).
void port_gc_collect_explicit(void *self) {
    if (WASM_GC_COLLECT_ANYWHERE || wasm_vm_called_from_python((mp_obj_t)self)) {
        collect_now(true);
    } else {
        gc_pending = true;
    }
}

// How much more the heap may grow (py/gc.c's gc_try_add_heap).
size_t gc_get_max_new_split(void) {
    size_t left = gc_grown < PORT_GC_GROWTH_MAX ? PORT_GC_GROWTH_MAX - gc_grown : 0;
    if (left < 4096) {
        limit_reached = true;       // less than any new area needs: the next growth fails
    }
    return left;
}

// A new heap area (MP_PLAT_ALLOC_HEAP), with its size kept in front of it so
// freeing it (an area the sweep found empty) gives the growth back.
#define AREA_HEADER 16              // keeps the area 16-byte aligned
void *port_gc_alloc_heap(size_t size) {
    uint8_t *p = malloc(size + AREA_HEADER);
    if (p == NULL) {
        return NULL;
    }
    *(size_t *)p = size;
    gc_grown += size;
    return p + AREA_HEADER;
}

// MP_PLAT_FREE_HEAP.
void port_gc_free_heap(void *area) {
    uint8_t *p = (uint8_t *)area - AREA_HEADER;
    gc_grown -= *(size_t *)p;
    free(p);
}

#endif // MICROPY_ENABLE_GC
