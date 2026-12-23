// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// memorymap.AddressRange on the RP2040 and RP2350 boards.  ports/raspberrypi/common-hal/memorymap/AddressRange.c
// dereferences the chips' addresses, outside wasm memory, so this mirrors its rules: its region tables (the base
// addresses from the pico-sdk's addressmap.h at 10.3.2's pin, a1438dff, the same at 11.0.1's 079c6f39), its construct check as written (it takes the
// first region starting at or after the range: a CircuitPython bug, in 10.3.2 and 11.0.1), "Address range not allowed"; IO
// accesses 4-byte aligned in address and length, else "Unable to access unaligned IO register"; XIP and ROM read-only,
// "Unable to write to read-only memory".  At the addresses (sim_memory.c): SIO's GPIO_IN, GPIO_OUT and GPIO_OE with their
// SET/CLR/XOR aliases (hardware/regs/sio.h's offsets, which differ between the chips) on the simulated pins, driving
// only pins in GPIO mode (function SIO, which digitalio selects when it claims a pin); the aliases read 0 (write-only);
// recorded deviations: SRAM and other registers keep what's written in the simulator's store, XIP (flash) and ROM read 0.
#include <string.h>
#include "py/runtime.h"
#include "shared-bindings/memorymap/AddressRange.h"
#include "common-hal/memorymap/sim_memory.h"
#include "port/port_memory.h"
#include "port/constants.h"

enum { SRAM, ROM, XIP, IO };
typedef struct {
    uint32_t start_address;
    uint32_t len;
    uint8_t type;
} rp2_range_t;

#if WASM_MEMORYMAP_RP2350
static const rp2_range_t rp2_ranges[] = {
    {0x00000000, 0x00004000, ROM},          // boot ROM
    {0x10000000, 0x00100000, XIP},          // XIP normal cache operation
    {0x14000000, 0x00100000, XIP},          // XIP bypass cache completely
    {0x18000000, 0x00100000, XIP},          // XIP cache maintenance
    {0x1c000000, 0x00100000, XIP},          // XIP skip cache and address translation
    {0x20000000, 0x20082000 - 0x20000000, SRAM},
    {0x40000000, 0x00070000, IO},           // APB peripherals
    {0x400c8000, 0x00004000, IO},           // XIP control registers
    {0x400d0000, 0x00004000, IO},           // XIP QMI registers
    {0x50000000, 0x00004000, IO},           // DMA registers
    {0x50100000, 0x00001000, SRAM},         // USB DPSRAM 4KB
    {0x50110000, 0x00004000, IO},           // USB registers
    {0x50200000, 0x00004000, IO},           // PIO0 registers
    {0x50300000, 0x00004000, IO},           // PIO1 registers
    {0x50400000, 0x00004000, IO},           // PIO2 registers
    {0xd0000000, 0x00001000, IO},           // SIO registers, no aliases
    {0xe0000000, 0x00004000, IO},           // PPB registers
};
enum { GPIO_IN = 0x04, GPIO_OUT = 0x10, OUT_SET = 0x18, OUT_CLR = 0x20, OUT_XOR = 0x28, GPIO_OE = 0x30, OE_SET = 0x38, OE_CLR = 0x40, OE_XOR = 0x48 };
#else
static const rp2_range_t rp2_ranges[] = {
    {0x00000000, 0x00004000, ROM},          // boot ROM
    {0x10000000, 0x00100000, XIP},          // XIP normal cache operation
    {0x11000000, 0x00100000, XIP},          // XIP check for hit, no update on miss
    {0x12000000, 0x00100000, XIP},          // XIP don't check for hit, no update on miss
    {0x13000000, 0x00100000, XIP},          // XIP bypass cache completely
    {0x14000000, 0x00004000, IO},           // XIP control registers
    {0x15000000, 0x00004000, SRAM},         // XIP SRAM 16KB XIP cache
    {0x18000000, 0x00004000, IO},           // XIP SSI registers
    {0x20000000, 0x00042000, SRAM},         // SRAM 256KB striped plus 16KB contiguous
    {0x21000000, 0x00040000, SRAM},         // SRAM0 to SRAM3 256KB non-striped
    {0x40000000, 0x00070000, IO},           // APB peripherals
    {0x50000000, 0x00004000, IO},           // DMA registers
    {0x50100000, 0x00001000, SRAM},         // USB DPSRAM 4KB
    {0x50110000, 0x00004000, IO},           // USB registers
    {0x50200000, 0x00004000, IO},           // PIO0 registers
    {0x50300000, 0x00004000, IO},           // PIO1 registers
    {0xd0000000, 0x00001000, IO},           // SIO registers, no aliases
    {0xe0000000, 0x00004000, IO},           // PPB registers
};
enum { GPIO_IN = 0x04, GPIO_OUT = 0x10, OUT_SET = 0x14, OUT_CLR = 0x18, OUT_XOR = 0x1c, GPIO_OE = 0x20, OE_SET = 0x24, OE_CLR = 0x28, OE_XOR = 0x2c };
#endif
#define SIO_BASE 0xd0000000u

void common_hal_memorymap_addressrange_construct(memorymap_addressrange_obj_t *self, uint8_t *start_address, size_t length) {
    uint32_t start = (uint32_t)(uintptr_t)start_address;
    for (size_t i = 0; i < MP_ARRAY_SIZE(rp2_ranges); i++) {
        if (start <= rp2_ranges[i].start_address) {     // (as the port's: the first region starting at or after it)
            uint64_t range_end = (uint64_t)rp2_ranges[i].start_address + rp2_ranges[i].len - 1;
            uint64_t end = (uint64_t)start + length - 1;
            if (start > range_end || end > range_end) {
                break;
            }
            self->start_address = start_address;
            self->len = length;
            self->type = rp2_ranges[i].type;
            return;
        }
    }
    mp_raise_ValueError(MP_ERROR_TEXT("Address range not allowed"));
}

size_t common_hal_memorymap_addressrange_get_length(const memorymap_addressrange_obj_t *self) {
    return self->len;
}

// A pin SIO drives: in GPIO mode, its function SIO, which digitalio selects when it claims the pin.
static bool sio_mode(uint32_t pin) {
    uint8_t role = gpio_slot(pin)[GPIO_ROLE];
    return role == ROLE_DIGITAL_IN || role == ROLE_DIGITAL_OUT;
}

static uint32_t io_read(uint32_t a) {
    if (a >= SIO_BASE && a < SIO_BASE + 0x1000) {
        switch (a - SIO_BASE) {
            case GPIO_IN: return wasm_gpio_bank_in(0);
            case GPIO_OUT: return wasm_gpio_bank_out(0, 0, sio_mode);
            case GPIO_OE: return wasm_gpio_bank_oe(0, 0, sio_mode);
            case OUT_SET: case OUT_CLR: case OUT_XOR: case OE_SET: case OE_CLR: case OE_XOR: return 0;
        }
    }
    return wasm_mm_store_read(a);
}

static void io_write(uint32_t a, uint32_t v) {
    if (a >= SIO_BASE && a < SIO_BASE + 0x1000) {
        uint32_t out = wasm_gpio_bank_out(0, 0, sio_mode), oe = wasm_gpio_bank_oe(0, 0, sio_mode);
        switch (a - SIO_BASE) {
            case GPIO_IN: return;                                   // (read-only)
            case GPIO_OUT: wasm_gpio_bank_set_out(0, 0, v, sio_mode); return;
            case OUT_SET: wasm_gpio_bank_set_out(0, 0, out | v, sio_mode); return;
            case OUT_CLR: wasm_gpio_bank_set_out(0, 0, out & ~v, sio_mode); return;
            case OUT_XOR: wasm_gpio_bank_set_out(0, 0, out ^ v, sio_mode); return;
            case GPIO_OE: wasm_gpio_bank_set_oe(0, 0, v, sio_mode); return;
            case OE_SET: wasm_gpio_bank_set_oe(0, 0, oe | v, sio_mode); return;
            case OE_CLR: wasm_gpio_bank_set_oe(0, 0, oe & ~v, sio_mode); return;
            case OE_XOR: wasm_gpio_bank_set_oe(0, 0, oe ^ v, sio_mode); return;
        }
    }
    wasm_mm_store_write(a, v);
}

void common_hal_memorymap_addressrange_set_bytes(const memorymap_addressrange_obj_t *self,
    size_t start_index, uint8_t *values, size_t len) {
    uint32_t a = (uint32_t)(uintptr_t)self->start_address + start_index;
    switch (self->type) {
        case SRAM:
            for (size_t i = 0; i < len; i++) {
                uint32_t w = (a + i) & ~3u, sh = 8 * ((a + i) & 3);
                wasm_mm_store_write(w, (wasm_mm_store_read(w) & ~(0xffu << sh)) | ((uint32_t)values[i] << sh));
            }
            break;
        case IO:
            if ((a & 3) || (len & 3)) {
                mp_raise_RuntimeError(MP_ERROR_TEXT("Unable to access unaligned IO register"));
            }
            for (size_t i = 0; i < len; i += 4) {
                uint32_t v;
                memcpy(&v, values + i, 4);
                io_write(a + i, v);
            }
            break;
        case XIP:
        case ROM:
            mp_raise_RuntimeError(MP_ERROR_TEXT("Unable to write to read-only memory"));
            break;
    }
}

void common_hal_memorymap_addressrange_get_bytes(const memorymap_addressrange_obj_t *self,
    size_t start_index, size_t len, uint8_t *values) {
    uint32_t a = (uint32_t)(uintptr_t)self->start_address + start_index;
    switch (self->type) {
        case SRAM:
            for (size_t i = 0; i < len; i++) {
                values[i] = (uint8_t)(wasm_mm_store_read(a + i) >> (8 * ((a + i) & 3)));
            }
            break;
        case XIP:
        case ROM:
            memset(values, 0, len);
            break;
        case IO:
            if ((a & 3) || (len & 3)) {
                mp_raise_RuntimeError(MP_ERROR_TEXT("Unable to access unaligned IO register"));
            }
            for (size_t i = 0; i < len; i += 4) {
                uint32_t v = io_read(a + i);
                memcpy(values + i, &v, 4);
            }
            break;
    }
}
