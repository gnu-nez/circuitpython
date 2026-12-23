// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The port heap of an RP2350 board with PSRAM (WASM_RP2_PSRAM_SIZE bytes: the Fruit Jam's 8 MB), as ports/raspberrypi's
// supervisor/port.c has it: two TLSF pools, internal RAM's (the board's pool: port_heap_get_bottom to _top) and the
// PSRAM's.  port_malloc gives PSRAM unless the block must be DMA-capable, and internal RAM when PSRAM has no room;
// port_free and port_realloc go by where the block is.  microcontroller.internal_memory's areas are DMA-capable blocks
// (supervisor/shared/port.c's port_heap_grow_internal).  The largest free block is the larger of the two pools'.

#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include "py/mpconfig.h"
#include "supervisor/port.h"
#include "supervisor/port_heap.h"
#include "lib/tlsf/tlsf.h"
#include "shared-bindings/microcontroller/__init__.h"

static tlsf_t _heap = NULL;
static tlsf_t _psram_heap = NULL;
// (From the host's memory, once: kept through chip resets, as the board's PSRAM chip is.)
static uint8_t *_psram = NULL;

static bool in_psram(const void *ptr) {
    return _psram != NULL && (const uint8_t *)ptr >= _psram && (const uint8_t *)ptr < _psram + WASM_RP2_PSRAM_SIZE;
}

void port_heap_init(void) {
    uint32_t *heap_bottom = port_heap_get_bottom();
    uint32_t *heap_top = port_heap_get_top();
    size_t size = (heap_top - heap_bottom) * sizeof(uint32_t);
    _heap = tlsf_create_with_pool(heap_bottom, size, size);
    if (_psram == NULL) {
        _psram = aligned_alloc(16, WASM_RP2_PSRAM_SIZE);
    }
    _psram_heap = tlsf_create_with_pool(_psram, WASM_RP2_PSRAM_SIZE, WASM_RP2_PSRAM_SIZE);
}

void *port_malloc(size_t size, bool dma_capable) {
    if (!dma_capable) {
        common_hal_mcu_disable_interrupts();
        void *block = tlsf_malloc(_psram_heap, size);
        common_hal_mcu_enable_interrupts();
        if (block) {
            return block;
        }
    }
    common_hal_mcu_disable_interrupts();
    void *block = tlsf_malloc(_heap, size);
    common_hal_mcu_enable_interrupts();
    return block;
}

void port_free(void *ptr) {
    common_hal_mcu_disable_interrupts();
    if (in_psram(ptr)) {
        tlsf_free(_psram_heap, ptr);
    } else {
        tlsf_free(_heap, ptr);
    }
    common_hal_mcu_enable_interrupts();
}

void *port_realloc(void *ptr, size_t size, bool dma_capable) {
    if ((ptr != NULL && in_psram(ptr)) || (ptr == NULL && !dma_capable)) {
        common_hal_mcu_disable_interrupts();
        void *block = tlsf_realloc(_psram_heap, ptr, size);
        common_hal_mcu_enable_interrupts();
        if (block) {
            return block;
        }
    }
    common_hal_mcu_disable_interrupts();
    void *new_ptr = tlsf_realloc(_heap, ptr, size);
    common_hal_mcu_enable_interrupts();
    return new_ptr;
}

#if CIRCUITPY_INTERNAL_MEMORY
bool port_heap_ptr_is_internal(const void *ptr) {
    return !in_psram(ptr);
}
#endif

bool port_buffer_is_dma_capable(const void *ptr, size_t len) {
    (void)len;
    return ptr != NULL && !in_psram(ptr);
}

static bool max_size_walker(void *ptr, size_t size, int used, void *user) {
    size_t *max_size = (size_t *)user;
    if (!used && *max_size < size) {
        *max_size = size;
    }
    return true;
}

size_t port_heap_get_largest_free_size(void) {
    size_t max_size = 0;
    tlsf_walk_pool(tlsf_get_pool(_heap), max_size_walker, &max_size);
    max_size = tlsf_fit_size(_heap, max_size);
    tlsf_walk_pool(tlsf_get_pool(_psram_heap), max_size_walker, &max_size);
    max_size = tlsf_fit_size(_psram_heap, max_size);
    return max_size;
}

// The memory model's view of the board's memory (gccollect.c): both pools.
bool wasm_heap_in_pools(const void *p) {
    return in_psram(p) || ((const uint32_t *)p >= port_heap_get_bottom() && (const uint32_t *)p < port_heap_get_top());
}

size_t wasm_heap_pools_size(void) {
    return WASM_RP2_PSRAM_SIZE + (size_t)((uint8_t *)port_heap_get_top() - (uint8_t *)port_heap_get_bottom());
}
