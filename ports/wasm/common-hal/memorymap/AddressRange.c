// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// memorymap.AddressRange for the simulated MagTag, with the ESP port's rules (ports/espressif/common-hal/memorymap/
// AddressRange.c): only these ranges, else "Address range not allowed" (the S2's, components/soc/esp32s2/include/soc/
// soc.h at the commit CircuitPython 10.3.2 pinned, 2b900d12, the same in 11.0.1's cb733171):
//   * RTC slow memory, SOC_RTC_DATA 0x50000000-0x50002000: the ULP co-processor's memory from its address 0
//     (port/ulp_sim.c's wasm_rtc_slow_mem), so Python and a ULP program share it, as on the chip;
//   * RTC fast memory, SOC_RTC_DRAM 0x3ff9e000-0x3ffa0000, kept through sleep;
//   * the RTC peripheral registers, 0x60008000-0x60009000 (the S2's bus alias of 0x3f408000: RTC_CNTL, RTCIO, SENS), the
//     register model the co-processor and espulp share (wasm_rtc_reg_read/write).
// The ESP chip layer dereferences those addresses; here each byte goes to its model.  Registers are words: a word access
// reads or writes one; a narrower one is a read-modify-write of its word (what the chip's bus does with it isn't
// modelled).
#include <string.h>
#include "shared-bindings/memorymap/AddressRange.h"
#include "py/runtime.h"
#include "port/ulp_sim.h"

#define RTC_DATA_LOW  0x50000000u
#define RTC_DATA_HIGH 0x50002000u
#define RTC_DRAM_LOW  0x3ff9e000u
#define RTC_DRAM_HIGH 0x3ffa0000u
#define RTC_REGS_LOW  0x60008000u
#define RTC_REGS_HIGH 0x60009000u

static uint8_t rtc_fast_mem[RTC_DRAM_HIGH - RTC_DRAM_LOW];

static const uint32_t allow_ranges[][2] = {
    {RTC_DATA_LOW, RTC_DATA_HIGH},      // ULP accessible RAM
    {RTC_DRAM_LOW, RTC_DRAM_HIGH},      // CPU accessible RAM preserved during sleep (RTC power domain on)
    {RTC_REGS_LOW, RTC_REGS_HIGH},      // RTC peripheral registers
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

static uint8_t *ram(uint32_t a) {
    if (a >= RTC_DATA_LOW && a < RTC_DATA_HIGH) {
        return &wasm_rtc_slow_mem[a - RTC_DATA_LOW];
    }
    if (a >= RTC_DRAM_LOW && a < RTC_DRAM_HIGH) {
        return &rtc_fast_mem[a - RTC_DRAM_LOW];
    }
    return NULL;
}

void common_hal_memorymap_addressrange_set_bytes(const memorymap_addressrange_obj_t *self,
    size_t start_index, uint8_t *values, size_t len) {
    uint32_t a = (uint32_t)(uintptr_t)self->start_address + start_index;
    if (ram(a)) {
        memcpy(ram(a), values, len);
        return;
    }
    if (len == 4 && (a & 3) == 0) {
        uint32_t v;
        memcpy(&v, values, 4);
        wasm_rtc_reg_write(a, v);
        return;
    }
    for (size_t i = 0; i < len; i++) {
        uint32_t w = (a + i) & ~3u, sh = 8 * ((a + i) & 3);
        wasm_rtc_reg_write(w, (wasm_rtc_reg_read(w) & ~(0xffu << sh)) | ((uint32_t)values[i] << sh));
    }
}

void common_hal_memorymap_addressrange_get_bytes(const memorymap_addressrange_obj_t *self,
    size_t start_index, size_t len, uint8_t *values) {
    uint32_t a = (uint32_t)(uintptr_t)self->start_address + start_index;
    if (ram(a)) {
        memcpy(values, ram(a), len);
        return;
    }
    if (len == 4 && (a & 3) == 0) {
        uint32_t v = wasm_rtc_reg_read(a);
        memcpy(values, &v, 4);
        return;
    }
    for (size_t i = 0; i < len; i++) {
        values[i] = (uint8_t)(wasm_rtc_reg_read((a + i) & ~3u) >> (8 * ((a + i) & 3)));
    }
}
