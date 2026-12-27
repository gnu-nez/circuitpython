// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP-IDF calls CircuitPython's own espidf binding makes, for the simulator.
//   heap_caps_*: a MagTag's IDF heap is its PSRAM, where CircuitPython's port heap (TLSF: the GC heap's areas and
//   port_malloc) lives, and the internal RAM its firmware leaves free.  Here: the board's pool, the same TLSF heap
//   (supervisor/shared/port.c, its control block at port_heap_get_bottom()), and the internal RAM the memory model
//   leaves free (gccollect.c), with the board's own total and a correction to its free bytes (WASM_ESPIDF_HEAP_TOTAL
//   and _FREE_EXTRA, from a real MagTag), so the figures are the board's at a program's start and move as its use does.
//   The largest free block is the pool's, as the board's PSRAM's is.
//   nvs_flash_*: the simulator has no NVS; nothing to erase.
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "nvs_flash.h"
#include "components/heap/include/esp_heap_caps.h"
#include "lib/tlsf/tlsf.h"
#include "supervisor/port.h"
#include "supervisor/port_heap.h"

#ifndef WASM_ESPIDF_HEAP_TOTAL
#error "an espidf board gives WASM_ESPIDF_HEAP_TOTAL and WASM_ESPIDF_HEAP_FREE_EXTRA (its mpconfigboard.h)"
#endif

size_t wasm_internal_ram_free(void);   // gccollect.c

static bool free_walker(void *ptr, size_t size, int used, void *user) {
    (void)ptr;
    if (!used) {
        *(size_t *)user += size;
    }
    return true;
}

static size_t pool_free(void) {
    size_t free_bytes = 0;
    tlsf_walk_pool(tlsf_get_pool((tlsf_t)port_heap_get_bottom()), free_walker, &free_bytes);
    return free_bytes;
}

size_t heap_caps_get_total_size(uint32_t caps) {
    (void)caps;
    return WASM_ESPIDF_HEAP_TOTAL;
}

size_t heap_caps_get_free_size(uint32_t caps) {
    (void)caps;
    long free_bytes = (long)pool_free() + (long)wasm_internal_ram_free() + WASM_ESPIDF_HEAP_FREE_EXTRA;
    if (free_bytes < 0) {
        return 0;
    }
    return (size_t)free_bytes < WASM_ESPIDF_HEAP_TOTAL ? (size_t)free_bytes : WASM_ESPIDF_HEAP_TOTAL;
}

size_t heap_caps_get_largest_free_block(uint32_t caps) {
    size_t largest = port_heap_get_largest_free_size();
    size_t free_bytes = heap_caps_get_free_size(caps);
    return largest < free_bytes ? largest : free_bytes;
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
