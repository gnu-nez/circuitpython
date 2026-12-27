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

#include "supervisor/port.h"         // port_malloc, the port heap (supervisor/shared/port.c)

bool wasm_heap_in_pools(const void *p);
size_t wasm_heap_pools_size(void);
#include "supervisor/port_heap.h"    // port_heap_get_largest_free_size

#if MICROPY_ENABLE_GC

#ifndef PORT_GC_GROWTH_MAX
#define PORT_GC_GROWTH_MAX (256u * 1024u * 1024u)   // the most the heap may overflow the board's pool by (below)
#endif

#ifndef WASM_GC_COLLECT_ANYWHERE
#define WASM_GC_COLLECT_ANYWHERE (0)                // 1 in the SPILL_POINTERS=1 build (Makefile)
#endif

bool wasm_vm_called_from_python(mp_obj_t callee);   // port/vm_abort.c

static bool gc_pending;
static size_t gc_grown;              // bytes of heap areas taken from the host, beyond the board's pool (below)
static bool limit_reached;           // the heap could grow no further, since the last collection
static bool limit_noted;             // the console has said so, in this VM
static bool overflow_live;           // after the last collection the heap still held overflow: live data beyond the pool
// The host's option to run without the board's memory limits (not board-like: for testing whether a program fails only
// for memory): the heap then grows from the host's memory whenever the pool can't take it, none
// of the caps below.  A chip reset restores it as the power-on image has it (the image is taken at boot, after the
// hosts set it), so the hosts set it again after one, for a change made since (the page's memory select).
static bool memory_unlimited;
__attribute__((export_name("cp_set_memory_unlimited")))
void cp_set_memory_unlimited(int on) {
    memory_unlimited = on != 0;
}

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
    // Out of the board's memory only if the live data itself exceeds the pool: an overflow area can outlive the
    // collection for a few small live objects in it while the pool has plenty of room (seen: 27 KB live in a 420 KB
    // pool, 256 KB of overflow kept, then MemoryError for 12 bytes, which a board, collecting early, never meets).
    if (gc_grown > 0) {
        gc_info_t info;
        gc_info(&info);
        overflow_live = info.used > wasm_heap_pools_size();
    } else {
        overflow_live = false;
    }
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
    overflow_live = false;
}

// gc.collect() (py/modgc.c's MICROPY_PORT_GC_COLLECT_EXPLICIT).
void port_gc_collect_explicit(void *self) {
    if (WASM_GC_COLLECT_ANYWHERE || wasm_vm_called_from_python((mp_obj_t)self)) {
        collect_now(true);
    } else {
        gc_pending = true;
    }
}

// The heap's growth, as a board's (the memory model): CircuitPython's MP_PLAT_ALLOC_HEAP is
// port_malloc(size, false) and its gc_get_max_new_split the port heap's largest free block (main.c:1203), the
// port heap being TLSF over the board's pool (supervisor/shared/port.c).  One difference, this simulator's: it
// collects only at a safe point (port_gc_safe_point, the start of a frame; gc_collect above only asks), where a
// board collects at once.  So while a collection is pending, a board would have collected and gone on, and the heap
// may grow beyond the pool from the host's memory (up to PORT_GC_GROWTH_MAX); the collection then runs at the safe
// point and the areas it empties go back (py/gc.c frees an empty area through MP_PLAT_FREE_HEAP).  Without this a
// program a board runs would fail here with MemoryError on a small board.  (WASM_GC_COLLECT_ANYWHERE builds collect
// at once, as a board: no overflow.)
// (Both pools on a board with PSRAM: port/rp2_psram_heap.c.)
MP_WEAK bool wasm_heap_in_pools(const void *p) {
    return (const uint32_t *)p >= port_heap_get_bottom() && (const uint32_t *)p < port_heap_get_top();
}

MP_WEAK size_t wasm_heap_pools_size(void) {
    return (size_t)((uint8_t *)port_heap_get_top() - (uint8_t *)port_heap_get_bottom());
}

static bool in_pool(const void *p) {
    return wasm_heap_in_pools(p);
}

// Only what a board's collection could make room for: no area bigger than that room (collectable_room: a board
// could never take it), and none while the last collection left live data beyond the pool (the program is out of the board's memory:
// the next allocation that needs more raises MemoryError, as on the board, at most a frame later).
static bool may_overflow(void) {
    return memory_unlimited || (gc_pending && !overflow_live);
}
// The room a board's collection could make for a new area: the pool's largest free block, and the heap's areas in
// the pool after its first, which a collection gives back when it empties them (the first area, the VM's start, and
// the Python stack never go).  An upper bound (freed areas needn't join the free block), not the whole pool.
static size_t collectable_room(void) {
    size_t room = port_heap_get_largest_free_size();
    for (mp_state_mem_area_t *a = MP_STATE_MEM(area).next; a != NULL; a = a->next) {
        if (in_pool(a)) {
            room += (size_t)(a->gc_pool_end - (uint8_t *)a);
        }
    }
    return room;
}

size_t gc_get_max_new_split(void) {
    size_t pool = port_heap_get_largest_free_size();
    if (!may_overflow()) {
        return pool;                // as main.c:1203: the board's limit
    }
    size_t left = gc_grown < PORT_GC_GROWTH_MAX ? PORT_GC_GROWTH_MAX - gc_grown : 0;
    size_t room = memory_unlimited ? left : collectable_room();
    if (left > room) {
        left = room;                // no area bigger than a board's collection could make room for
    }
    if (left < 4096) {
        limit_reached = true;       // less than any new area needs: the next growth fails
    }
    return pool > left ? pool : left;
}

// MP_PLAT_ALLOC_HEAP: port_malloc, as CircuitPython's; the host's only while a collection is pending, its size kept
// in front of it so freeing it gives the overflow back.
#define AREA_HEADER 16              // keeps the area 16-byte aligned
void *port_gc_alloc_heap(size_t size) {
    void *area = port_malloc(size, false);
    if (area != NULL || !may_overflow() || (!memory_unlimited && size > collectable_room())) {
        return area;
    }
    uint8_t *p = malloc(size + AREA_HEADER);
    if (p == NULL) {
        return NULL;
    }
    *(size_t *)p = size;
    gc_grown += size;
    return p + AREA_HEADER;
}

#if CIRCUITPY_INTERNAL_MEMORY && !defined(WASM_RP2_PSRAM_SIZE)
// microcontroller.internal_memory: py/gc.c's areas in internal RAM (MP_PLAT_ALLOC_HEAP_INTERNAL,
// MP_PLAT_PTR_IS_INTERNAL).  A board whose heap is in internal RAM already (WASM_INTERNAL_RAM_FREE 0: the Pico 2 W's
// RP2350, without PSRAM) has nothing to do, as gc_internal_memory_enter() finds.  A board whose heap is in PSRAM
// (the MagTag's ESP32-S2) takes its internal areas from the host's memory, outside the board's pool, up to the
// internal RAM its firmware leaves free (WASM_INTERNAL_RAM_FREE) less the 64 KB ports/espressif's
// port_heap_grow_internal() leaves the IDF.  A collection that empties an area gives it back (port_gc_free_heap),
// as gc_deinit's does for them all at a VM's end.  A board collects when an allocation fails, so a program that tries
// again after a MemoryError has the failed attempt's garbage freed first.  Here the collection waits for the next
// safe point, and the garbage takes up internal areas until then, so the next attempt can fail sooner than on a
// board: on the MagTag, a search down from 256 KB in 1 KB steps finds 2 to 19 KB where the board finds 34 KB.
#define INTERNAL_RAM_RESERVE (64 * 1024)
#define INTERNAL_AREAS_MAX 32
static struct { uint8_t *start; size_t size; } internal_areas[INTERNAL_AREAS_MAX];
static size_t internal_used;

bool port_heap_ptr_is_internal(const void *ptr) {
    #if WASM_INTERNAL_RAM_FREE == 0
    (void)ptr;
    return true;
    #else
    for (size_t i = 0; i < INTERNAL_AREAS_MAX; i++) {
        if ((const uint8_t *)ptr >= internal_areas[i].start && (const uint8_t *)ptr < internal_areas[i].start + internal_areas[i].size) {
            return true;
        }
    }
    return false;
    #endif
}

void *port_heap_grow_internal(size_t size) {
    if (WASM_INTERNAL_RAM_FREE == 0 || internal_used + size + INTERNAL_RAM_RESERVE > WASM_INTERNAL_RAM_FREE) {
        return NULL;
    }
    for (size_t i = 0; i < INTERNAL_AREAS_MAX; i++) {
        if (internal_areas[i].start == NULL) {
            uint8_t *area = aligned_alloc(16, (size + 15) & ~(size_t)15);
            if (area != NULL) {
                internal_areas[i].start = area;
                internal_areas[i].size = size;
                internal_used += size;
            }
            return area;
        }
    }
    return NULL;
}

// The internal RAM left free: what the firmware leaves, less the areas taken (espidf's heap figures).
size_t wasm_internal_ram_free(void) {
    return WASM_INTERNAL_RAM_FREE > internal_used ? WASM_INTERNAL_RAM_FREE - internal_used : 0;
}

// An internal area going back: true if it was one.
static bool free_internal_area(void *area) {
    for (size_t i = 0; i < INTERNAL_AREAS_MAX; i++) {
        if (internal_areas[i].start == area) {
            internal_used -= internal_areas[i].size;
            internal_areas[i].start = NULL;
            internal_areas[i].size = 0;
            free(area);
            return true;
        }
    }
    return false;
}
#endif

// MP_PLAT_FREE_HEAP: back where it came from.
void port_gc_free_heap(void *area) {
    #if CIRCUITPY_INTERNAL_MEMORY && !defined(WASM_RP2_PSRAM_SIZE)
    if (free_internal_area(area)) {
        return;
    }
    #endif
    if (in_pool(area)) {
        port_free(area);
        return;
    }
    uint8_t *p = (uint8_t *)area - AREA_HEADER;
    gc_grown -= *(size_t *)p;
    free(p);
}

#endif // MICROPY_ENABLE_GC
