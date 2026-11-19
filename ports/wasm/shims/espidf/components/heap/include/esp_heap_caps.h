// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for the ESP-IDF's esp_heap_caps.h (espidf.heap_caps_*): the IDF's heap, outside
// CircuitPython's VM heap, is here the simulator's own C heap (port/espidf.c): its figures, not a MagTag's.
#pragma once
#include <stddef.h>
#include <stdint.h>
#define MALLOC_CAP_8BIT (1 << 2)
size_t heap_caps_get_total_size(uint32_t caps);
size_t heap_caps_get_free_size(uint32_t caps);
size_t heap_caps_get_largest_free_block(uint32_t caps);
