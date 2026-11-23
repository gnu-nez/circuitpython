// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// memorymap.AddressRange on the nRF52840 boards.  ports/nordic/common-hal/memorymap/AddressRange.c dereferences the
// chip's addresses, outside wasm memory, so this mirrors its rules: its NRF52 ranges (flash 0-0x100000, FICR and UICR
// 0x10000000-0x10002000, RAM 0x20000000-0x20040000, peripherals 0x40000000-0x60000000), "Address range not allowed",
// and its accesses (one aligned 1, 2, 4 or 8-byte access, else byte by byte; no read-only or alignment errors).  At the
// addresses (sim_memory.c): the GPIO ports' registers (adafruit/nrfx ab21106e, mdk/nrf52840.h: P0 0x50000000, P1
// 0x50000300; OUT 0x504, OUTSET 0x508, OUTCLR 0x50C, IN 0x510, DIR 0x514, DIRSET 0x518, DIRCLR 0x51C) on the simulated
// pins (P0.n is pin n, P1.n pin 32 + n), driving pins no peripheral holds; recorded deviations: flash, FICR and UICR read
// 0 and ignore writes (writing flash needs the NVMC in write mode, not modelled), RAM and other registers keep what's
// written in the simulator's store.
#include <string.h>
#include "py/runtime.h"
#include "shared-bindings/memorymap/AddressRange.h"
#include "common-hal/memorymap/sim_memory.h"
#include "port/port_memory.h"
#include "port/constants.h"

static const uint32_t allow_ranges[][2] = {
    {0x00000000, 0x00100000},   // FLASH
    {0x10000000, 0x10002000},   // FICR & UICR ranges
    {0x20000000, 0x20040000},   // RAM
    {0x40000000, 0x60000000},   // PERIPHERALS
};

void common_hal_memorymap_addressrange_construct(memorymap_addressrange_obj_t *self, uint8_t *start_address, size_t length) {
    uint32_t start = (uint32_t)(uintptr_t)start_address;
    bool allowed = false;
    for (size_t i = 0; i < MP_ARRAY_SIZE(allow_ranges); i++) {
        if (allow_ranges[i][0] <= start && (uint64_t)start + length <= allow_ranges[i][1]) {
            allowed = true;
            break;
        }
    }
    if (!allowed) {
        mp_raise_ValueError(MP_ERROR_TEXT("Address range not allowed"));
    }
    self->start_address = start_address;
    self->len = length;
}

size_t common_hal_memorymap_addressrange_get_length(const memorymap_addressrange_obj_t *self) {
    return self->len;
}

// A pin the GPIO registers drive: one no peripheral holds.
static bool gpio_mode(uint32_t pin) {
    uint8_t role = gpio_slot(pin)[GPIO_ROLE];
    return role == ROLE_UNCLAIMED || role == ROLE_DIGITAL_IN || role == ROLE_DIGITAL_OUT;
}

enum { OUT = 0x504, OUTSET = 0x508, OUTCLR = 0x50C, IN = 0x510, DIR = 0x514, DIRSET = 0x518, DIRCLR = 0x51C };

// The GPIO port at a, if any: its bank (0: P0, 1: P1) and register offset.
static bool gpio_reg(uint32_t a, uint32_t *bank, uint32_t *off) {
    if (a >= 0x50000000 + OUT && a <= 0x50000000 + DIRCLR) {
        *bank = 0;
        *off = a - 0x50000000;
        return true;
    }
    if (a >= 0x50000300 + OUT && a <= 0x50000300 + DIRCLR) {
        *bank = 1;
        *off = a - 0x50000300;
        return true;
    }
    return false;
}

static uint32_t word_read(uint32_t a) {
    uint32_t bank, off;
    if (a < 0x00100000 || (a >= 0x10000000 && a < 0x10002000)) {
        return 0;
    }
    if (gpio_reg(a, &bank, &off)) {
        switch (off) {
            case IN: return wasm_gpio_bank_in(bank * 32);
            case OUT: case OUTSET: case OUTCLR: return wasm_gpio_bank_out(bank, bank * 32, gpio_mode);
            case DIR: case DIRSET: case DIRCLR: return wasm_gpio_bank_oe(bank, bank * 32, gpio_mode);
        }
    }
    return wasm_mm_store_read(a);
}

static void word_write(uint32_t a, uint32_t v) {
    uint32_t bank, off;
    if (a < 0x00100000 || (a >= 0x10000000 && a < 0x10002000)) {
        return;
    }
    if (gpio_reg(a, &bank, &off)) {
        uint32_t out = wasm_gpio_bank_out(bank, bank * 32, gpio_mode), dir = wasm_gpio_bank_oe(bank, bank * 32, gpio_mode);
        switch (off) {
            case IN: return;                                        // (read-only)
            case OUT: wasm_gpio_bank_set_out(bank, bank * 32, v, gpio_mode); return;
            case OUTSET: wasm_gpio_bank_set_out(bank, bank * 32, out | v, gpio_mode); return;
            case OUTCLR: wasm_gpio_bank_set_out(bank, bank * 32, out & ~v, gpio_mode); return;
            case DIR: wasm_gpio_bank_set_oe(bank, bank * 32, v, gpio_mode); return;
            case DIRSET: wasm_gpio_bank_set_oe(bank, bank * 32, dir | v, gpio_mode); return;
            case DIRCLR: wasm_gpio_bank_set_oe(bank, bank * 32, dir & ~v, gpio_mode); return;
        }
    }
    wasm_mm_store_write(a, v);
}

static uint8_t byte_read(uint32_t a) {
    return (uint8_t)(word_read(a & ~3u) >> (8 * (a & 3)));
}

static void byte_write(uint32_t a, uint8_t v) {
    uint32_t w = a & ~3u, sh = 8 * (a & 3);
    word_write(w, (word_read(w) & ~(0xffu << sh)) | ((uint32_t)v << sh));
}

// As the port's: an aligned 4 (or 8) byte access is whole words, otherwise bytes (a register sees each).
void common_hal_memorymap_addressrange_set_bytes(const memorymap_addressrange_obj_t *self,
    size_t start_index, uint8_t *values, size_t len) {
    uint32_t a = (uint32_t)(uintptr_t)self->start_address + start_index;
    if ((len == 4 || len == 8) && (a % len) == 0) {
        for (size_t i = 0; i < len; i += 4) {
            uint32_t v;
            memcpy(&v, values + i, 4);
            word_write(a + i, v);
        }
        return;
    }
    for (size_t i = 0; i < len; i++) {
        byte_write(a + i, values[i]);
    }
}

void common_hal_memorymap_addressrange_get_bytes(const memorymap_addressrange_obj_t *self,
    size_t start_index, size_t len, uint8_t *values) {
    uint32_t a = (uint32_t)(uintptr_t)self->start_address + start_index;
    if ((len == 4 || len == 8) && (a % len) == 0) {
        for (size_t i = 0; i < len; i += 4) {
            uint32_t v = word_read(a + i);
            memcpy(values + i, &v, 4);
        }
        return;
    }
    for (size_t i = 0; i < len; i++) {
        values[i] = byte_read(a + i);
    }
}
