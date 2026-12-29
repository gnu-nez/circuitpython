// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#if CIRCUITPY_AIRLIFT
#include "shared-module/_airlift/socketpool.h"
#else
#include "py/obj.h"

typedef struct {
    mp_obj_base_t base;
    mp_obj_t radio;
} socketpool_socketpool_obj_t;
#endif
