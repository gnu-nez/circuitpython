// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// alarm.sleep_memory: a static buffer, so it survives the VM restart that a
// deep-sleep wake causes; it starts zeroed when the WASM instance starts
// (power-on).

#include <string.h>

#include "shared-bindings/alarm/SleepMemory.h"

static uint8_t _sleep_mem[WASM_ALARM_SLEEP_MEMORY_LENGTH];

// Kept through a chip reset by the chip's rule (port/chip_reset.c, chips/<chip>/chip.h).
void *wasm_alarm_sleep_memory_region(size_t *n) {
    *n = sizeof(_sleep_mem);
    return _sleep_mem;
}

// A reset (the RESET button, microcontroller.reset()) clears it: it survives deep sleep only.
void wasm_alarm_sleep_memory_clear(void) {
    memset(_sleep_mem, 0, sizeof(_sleep_mem));
}

uint32_t common_hal_alarm_sleep_memory_get_length(alarm_sleep_memory_obj_t *self) {
    return sizeof(_sleep_mem);
}

bool common_hal_alarm_sleep_memory_set_bytes(alarm_sleep_memory_obj_t *self, uint32_t start_index, const uint8_t *values, uint32_t len) {
    if (start_index + len > sizeof(_sleep_mem)) {
        return false;
    }
    memcpy(&_sleep_mem[start_index], values, len);
    return true;
}

void common_hal_alarm_sleep_memory_get_bytes(alarm_sleep_memory_obj_t *self, uint32_t start_index, uint8_t *values, uint32_t len) {
    if (start_index + len > sizeof(_sleep_mem)) {
        return;
    }
    memcpy(values, &_sleep_mem[start_index], len);
}
