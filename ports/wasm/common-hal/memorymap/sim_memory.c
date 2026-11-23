// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// See sim_memory.h.  The store: 4096 words (16 KB) at most, a program that writes more gets MemoryError (the simulator's
// limit, recorded: a board's RAM holds CircuitPython itself, which the simulator can't present).  The GPIO banks change a
// pin as common-hal/digitalio does (its slot's direction and value, GF_C_WROTE, NOTIFY_PIN_CHANGED when it changes).
#include <string.h>
#include "py/runtime.h"
#include "common-hal/memorymap/sim_memory.h"
#include "port/ffi_imports.h"
#include "port/hal.h"
#include "port/port_memory.h"
#include "port/constants.h"

#define STORE_WORDS 4096
static uint32_t store_addr[STORE_WORDS], store_value[STORE_WORDS];
static uint32_t store_used = 0;

static int store_find(uint32_t a) {
    for (uint32_t i = 0; i < store_used; i++) {
        if (store_addr[i] == a) {
            return (int)i;
        }
    }
    return -1;
}

uint32_t wasm_mm_store_read(uint32_t addr) {
    int i = store_find(addr & ~3u);
    return i < 0 ? 0 : store_value[i];
}

void wasm_mm_store_write(uint32_t addr, uint32_t value) {
    int i = store_find(addr & ~3u);
    if (i < 0) {
        if (store_used == STORE_WORDS) {
            mp_raise_msg(&mp_type_MemoryError, NULL);
        }
        i = (int)store_used++;
        store_addr[i] = addr & ~3u;
    }
    store_value[i] = value;
}

static uint32_t out_latch[2], oe_latch[2];

uint32_t wasm_gpio_bank_in(uint32_t first_pin) {
    uint32_t v = 0;
    for (uint32_t i = 0; i < 32 && first_pin + i < GPIO_MAX_PINS; i++) {
        if (gpio_slot(first_pin + i)[GPIO_VALUE]) {
            v |= 1u << i;
        }
    }
    return v;
}

// For the pins the registers control, what the pins are (digitalio drives them through the same registers on a board: a
// pin it made an output has its OE bit set and its OUT bit its level); for the others, the latch.
uint32_t wasm_gpio_bank_out(uint32_t bank, uint32_t first_pin, wasm_gpio_mode_fn mode) {
    uint32_t v = out_latch[bank & 1];
    for (uint32_t i = 0; i < 32 && first_pin + i < GPIO_MAX_PINS; i++) {
        if (mode(first_pin + i)) {
            uint8_t *slot = gpio_slot(first_pin + i);
            bool bit = slot[GPIO_DIRECTION] != HAL_DIR_INPUT ? slot[GPIO_VALUE] != 0 : ((v >> i) & 1);
            v = (v & ~(1u << i)) | ((uint32_t)bit << i);
        }
    }
    return v;
}

uint32_t wasm_gpio_bank_oe(uint32_t bank, uint32_t first_pin, wasm_gpio_mode_fn mode) {
    uint32_t v = oe_latch[bank & 1];
    for (uint32_t i = 0; i < 32 && first_pin + i < GPIO_MAX_PINS; i++) {
        if (mode(first_pin + i)) {
            bool bit = gpio_slot(first_pin + i)[GPIO_DIRECTION] != HAL_DIR_INPUT;
            v = (v & ~(1u << i)) | ((uint32_t)bit << i);
        }
    }
    return v;
}

static void drive(uint32_t pin, bool output, bool level) {
    uint8_t *slot = gpio_slot(pin);
    if (output) {
        bool changed = slot[GPIO_DIRECTION] != HAL_DIR_OUTPUT || slot[GPIO_VALUE] != (level ? 1 : 0);
        slot[GPIO_DIRECTION] = HAL_DIR_OUTPUT;
        slot[GPIO_VALUE] = level ? 1 : 0;
        slot[GPIO_FLAGS] |= GF_C_WROTE;
        if (changed) {
            ffi_notify(NOTIFY_PIN_CHANGED, pin, slot[GPIO_VALUE], NOTIFY_DRIVEN);
        }
    } else if (slot[GPIO_DIRECTION] != HAL_DIR_INPUT) {
        slot[GPIO_DIRECTION] = HAL_DIR_INPUT;
        ffi_notify(NOTIFY_PIN_CHANGED, pin, slot[GPIO_VALUE], NOTIFY_DRIVEN);
    }
}

static void apply(uint32_t bank, uint32_t first_pin, wasm_gpio_mode_fn mode) {
    for (uint32_t i = 0; i < 32 && first_pin + i < GPIO_MAX_PINS; i++) {
        if (mode(first_pin + i)) {
            drive(first_pin + i, (oe_latch[bank & 1] >> i) & 1, (out_latch[bank & 1] >> i) & 1);
        }
    }
}

void wasm_gpio_bank_set_out(uint32_t bank, uint32_t first_pin, uint32_t value, wasm_gpio_mode_fn mode) {
    oe_latch[bank & 1] = wasm_gpio_bank_oe(bank, first_pin, mode);     // (the other register as the pins are)
    out_latch[bank & 1] = value;
    apply(bank, first_pin, mode);
}

void wasm_gpio_bank_set_oe(uint32_t bank, uint32_t first_pin, uint32_t value, wasm_gpio_mode_fn mode) {
    out_latch[bank & 1] = wasm_gpio_bank_out(bank, first_pin, mode);   // (the other register as the pins are)
    oe_latch[bank & 1] = value;
    apply(bank, first_pin, mode);
}
