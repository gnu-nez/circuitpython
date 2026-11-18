// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// nvm.ByteArray for the simulator: the object as the other ports have it (the bytes are the port's own
// store, common-hal/nvm/ByteArray.c, not flash at an address).

#pragma once

#include "py/obj.h"

typedef struct {
    mp_obj_base_t base;
    uint8_t *start_address;     // (unused here: the store is ByteArray.c's)
    uint32_t len;
} nvm_bytearray_obj_t;
