// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// What the simulator puts at the addresses memorymap reaches on the RP2 and nRF boards (AddressRange_rp2.c,
// AddressRange_nrf.c, which mirror those ports' rules): a GPIO bank's registers on the simulated pins, and a store of
// words that keeps what's written for the memory and registers the simulator doesn't model (reads 0 until then).
#pragma once
#include <stdbool.h>
#include <stdint.h>

uint32_t wasm_mm_store_read(uint32_t addr);                  // a word (addr & ~3): what was written, or 0
void wasm_mm_store_write(uint32_t addr, uint32_t value);     // MemoryError when the store is full (the simulator's limit)

// A bank of GPIO pins first_pin .. first_pin + 31 (those the chip has): the levels the pads read (every pin), and the
// output latch and output enable, which drive a pin only where gpio_mode says the register controls it.
typedef bool (*wasm_gpio_mode_fn)(uint32_t pin);
uint32_t wasm_gpio_bank_in(uint32_t first_pin);
uint32_t wasm_gpio_bank_out(uint32_t bank, uint32_t first_pin, wasm_gpio_mode_fn mode);
uint32_t wasm_gpio_bank_oe(uint32_t bank, uint32_t first_pin, wasm_gpio_mode_fn mode);
void wasm_gpio_bank_set_out(uint32_t bank, uint32_t first_pin, uint32_t value, wasm_gpio_mode_fn mode);
void wasm_gpio_bank_set_oe(uint32_t bank, uint32_t first_pin, uint32_t value, wasm_gpio_mode_fn mode);
