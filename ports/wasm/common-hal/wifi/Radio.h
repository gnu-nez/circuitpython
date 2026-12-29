// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "py/obj.h"

// The radio's state is port/simnet.c's (shared with the wifi stand-in); the object only names it.
typedef struct {
    mp_obj_base_t base;
} wifi_radio_obj_t;
