// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once

#include "py/obj.h"

#include WASM_CHIP_H

// Bytes kept across deep sleep (lost on power-on): the chip's (CHIP_SLEEP_MEMORY_LENGTH), else 4 KB.
#ifndef WASM_ALARM_SLEEP_MEMORY_LENGTH
#ifdef CHIP_SLEEP_MEMORY_LENGTH
#define WASM_ALARM_SLEEP_MEMORY_LENGTH CHIP_SLEEP_MEMORY_LENGTH
#else
#define WASM_ALARM_SLEEP_MEMORY_LENGTH (4 * 1024)
#endif
#endif

typedef struct {
    mp_obj_base_t base;
} alarm_sleep_memory_obj_t;
