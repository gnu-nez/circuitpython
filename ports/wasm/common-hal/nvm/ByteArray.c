// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// nvm.ByteArray (microcontroller.nvm) for the simulator: CIRCUITPY_INTERNAL_NVM_SIZE bytes (the chip family's
// size, chips/<chip>/chip.h), erased (0xFF, as fresh flash) until written.  Kept across soft reboots and
// resets, as a board's survive them, for as long as the simulator runs (not yet across a page reload or a
// power cycle: FUTURE-WORK).

#include <string.h>
#include "shared-bindings/nvm/ByteArray.h"

// Erased flash reads 0xFF: the store starts so (a static initialiser, not a lazy erase with a flag, which a chip reset
// would put back to "not yet" and so erase what NVM keeps: D36, found by the watchdog test).
static uint8_t nvm_store[CIRCUITPY_INTERNAL_NVM_SIZE] = { [0 ... CIRCUITPY_INTERNAL_NVM_SIZE - 1] = 0xFF };

// Flash: kept through a chip reset (port/chip_reset.c).
void *wasm_nvm_region(size_t *n) {
    *n = sizeof(nvm_store);
    return nvm_store;
}

uint32_t common_hal_nvm_bytearray_get_length(const nvm_bytearray_obj_t *self) {
    return self->len;
}

bool common_hal_nvm_bytearray_set_bytes(const nvm_bytearray_obj_t *self, uint32_t start_index, uint8_t *values, uint32_t len) {
    if (start_index > self->len || len > self->len - start_index) {
        return false;
    }
    memcpy(nvm_store + start_index, values, len);
    return true;
}

void common_hal_nvm_bytearray_get_bytes(const nvm_bytearray_obj_t *self, uint32_t start_index, uint32_t len, uint8_t *values) {
    memcpy(values, nvm_store + start_index, len);
}
