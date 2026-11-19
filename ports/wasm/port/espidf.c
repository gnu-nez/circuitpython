// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP-IDF calls CircuitPython's own espidf binding makes, for the simulator.
//   heap_caps_*: the IDF's heap is the memory outside CircuitPython's VM heap; here that's the simulator's own C
//   heap, from __heap_base (the VM heap is in the port's static memory, below it) to the end of WebAssembly memory:
//   its size, less what the C allocator has handed out (wasi-libc keeps no statistics, no mallinfo: the linker routes
//   malloc, calloc, realloc and free through the counters below, --wrap, each block counted by malloc_usable_size);
//   the largest free block is given as the free total (fragmentation isn't seen).  The simulator's figures (about
//   744 KB of C heap, measured), not a MagTag's: values measured on a real MagTag are to replace them (FUTURE-WORK).
//   nvs_flash_*: the simulator has no NVS; nothing to erase.
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "nvs_flash.h"
#include "components/heap/include/esp_heap_caps.h"
#include <malloc.h>

extern unsigned char __heap_base;

static size_t heap_end(void) {
    return (size_t)__builtin_wasm_memory_size(0) * 65536;
}

size_t heap_caps_get_total_size(uint32_t caps) {
    (void)caps;
    return heap_end() - (size_t)&__heap_base;
}

// The C allocator's bytes in use (signed: a block counted out but not in, from an allocator not wrapped, can't
// take it below zero for long).
static long c_heap_in_use;
size_t malloc_usable_size(void *p);
void *__real_malloc(size_t n);
void *__real_calloc(size_t n, size_t size);
void *__real_realloc(void *p, size_t n);
void __real_free(void *p);
void *__wrap_malloc(size_t n) {
    void *p = __real_malloc(n);
    if (p) {
        c_heap_in_use += malloc_usable_size(p);
    }
    return p;
}
void *__wrap_calloc(size_t n, size_t size) {
    void *p = __real_calloc(n, size);
    if (p) {
        c_heap_in_use += malloc_usable_size(p);
    }
    return p;
}
void *__wrap_realloc(void *p, size_t n) {
    long before = p ? (long)malloc_usable_size(p) : 0;
    void *q = __real_realloc(p, n);
    if (q) {
        c_heap_in_use += (long)malloc_usable_size(q) - before;
    } else if (n == 0) {
        c_heap_in_use -= before;
    }
    return q;
}
void __wrap_free(void *p) {
    if (p) {
        c_heap_in_use -= malloc_usable_size(p);
    }
    __real_free(p);
}

size_t heap_caps_get_free_size(uint32_t caps) {
    size_t total = heap_caps_get_total_size(caps);
    size_t used = c_heap_in_use > 0 ? (size_t)c_heap_in_use : 0;
    return used < total ? total - used : 0;
}

size_t heap_caps_get_largest_free_block(uint32_t caps) {
    return heap_caps_get_free_size(caps);
}

esp_err_t nvs_flash_init(void) {
    return ESP_OK;
}
esp_err_t nvs_flash_deinit(void) {
    return ESP_OK;
}
esp_err_t nvs_flash_erase(void) {
    return ESP_OK;
}
