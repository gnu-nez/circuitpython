// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// port/chip_reset.c — a chip reset (DECISIONS D36): the Reset button, microcontroller.reset(), a watchdog's, a
// deep-sleep wake on battery.  A real chip's reset reinitialises its RAM (all but RTC memory), so here the host puts the
// firmware's memory above the stack back to its power-on image (js/chip-reset.mjs), keeping only what this lists (the
// drive and NVM as flash, the board's power, and by the chip's rules sleep_memory, RTC memory, the RTC, the wake), then
// calls cp_chip_power_on(), which applies what was carried: the reset reason, the time where the chip keeps it, the
// clock's origin, and code.py to run after boot.py, as a board starts after any reset.
#include <stdbool.h>
#include <stddef.h>
#include <string.h>
#include "py/mpconfig.h"
#include "port/constants.h"
#include "port/chip_reset.h"

#ifndef CHIP_SLEEP_MEMORY_KEPT
#define CHIP_SLEEP_MEMORY_KEPT(kind) 1
#endif
#ifndef CHIP_RTC_TIME_RULE
#define CHIP_RTC_TIME_RULE CHIP_RTC_TIME_RESTARTS
#endif

uintptr_t fat_image_addr(void);                       // port/ram_flash.c
uint32_t fat_image_size(void);
void wasm_ticks_restart(void);                        // port/wasi_mphal.c
void wasm_set_reset_cause(uint8_t cause);             // port/port_step.c
void wasm_power_on_after_reset(bool waking);
#if CIRCUITPY_NVM
void *wasm_nvm_region(size_t *n);                     // common-hal/nvm
#endif
#if CIRCUITPY_ALARM
void *wasm_alarm_sleep_memory_region(size_t *n);      // common-hal/alarm/SleepMemory.c
void wasm_alarm_keep_regions(void (*keep)(const void *, size_t), bool wake);   // common-hal/alarm
#endif
#if CIRCUITPY_ESPULP
void wasm_ulp_keep_regions(void (*keep)(const void *, size_t));                  // port/ulp_sim.c
#endif
#if CIRCUITPY_RTC
int64_t wasm_rtc_board_time_s(void);                  // common-hal/rtc
void wasm_rtc_set_board_time_s(int64_t s);
void *wasm_rtc_offset_region(size_t *n);
#endif

typedef struct { uint32_t addr, len; } keep_t;
static keep_t _keep[16];
static size_t _n_keep;
static uint8_t _pending;
// What crosses the reset beyond the kept regions (itself kept): applied by cp_chip_power_on.
static struct { uint8_t kind, cause, has_time; int64_t board_time_s; uint32_t saved_word; } _carry;

// The port's saved word (supervisor/port.h): what a chip keeps across a reset and loses at power-off (the SAMD a word of
// RAM, the RP2 the watchdog's scratch registers, the nRF GPREGRET, the ESP32 its RTC memory).  Safe mode carries its
// reason in it (supervisor/shared/safe_mode.c).  Here in _carry, which a chip reset keeps (D36) and power-on clears.
void port_set_saved_word(uint32_t value) {
    _carry.saved_word = value;
}

uint32_t port_get_saved_word(void) {
    return _carry.saved_word;
}

static void keep(const void *p, size_t n) {
    if (p != NULL && n > 0 && _n_keep < sizeof(_keep) / sizeof(_keep[0])) {
        _keep[_n_keep].addr = (uint32_t)(uintptr_t)p;
        _keep[_n_keep].len = (uint32_t)n;
        _n_keep++;
    }
}

void wasm_chip_reset_begin(uint8_t kind, uint8_t cause) {
    _carry.kind = kind;
    _carry.cause = cause;
    _carry.has_time = 0;
    #if CIRCUITPY_RTC
    if (CHIP_RTC_TIME_RULE == CHIP_RTC_TIME_CONTINUES && kind != CHIP_RESET_BUTTON) {
        _carry.board_time_s = wasm_rtc_board_time_s();      // (the time since power-on starts again: re-set after)
        _carry.has_time = 1;
    }
    #endif
    _pending = kind;
}

__attribute__((export_name("cp_chip_reset_pending")))
uint32_t cp_chip_reset_pending(void) {
    return _pending;
}

__attribute__((export_name("cp_chip_keep_list")))
uint32_t cp_chip_keep_list(uint32_t kind) {
    _n_keep = 0;
    keep(&_carry, sizeof(_carry));
    keep((const void *)fat_image_addr(), fat_image_size());     // the drive: flash
    size_t n;
    #if CIRCUITPY_NVM
    void *nvm = wasm_nvm_region(&n);
    keep(nvm, n);                                               // NVM: flash
    #endif
    #if CIRCUITPY_ALARM
    wasm_alarm_keep_regions(keep, kind == CHIP_RESET_DEEP_SLEEP);   // the board's power; on a wake, the wake
    if (CHIP_SLEEP_MEMORY_KEPT(kind)) {
        void *sm = wasm_alarm_sleep_memory_region(&n);
        keep(sm, n);
        #if CIRCUITPY_ESPULP
        wasm_ulp_keep_regions(keep);                            // RTC slow memory and registers, as sleep_memory
        #endif
    }
    #endif
    #if CIRCUITPY_RTC
    if (CHIP_RTC_TIME_RULE == CHIP_RTC_OFFSET_KEPT) {
        void *off = wasm_rtc_offset_region(&n);
        keep(off, n);
    }
    #endif
    (void)n;
    return (uint32_t)_n_keep;
}

__attribute__((export_name("cp_chip_keep_table")))
uintptr_t cp_chip_keep_table(void) {
    return (uintptr_t)_keep;
}

__attribute__((export_name("cp_static_base")))
uintptr_t cp_static_base(void) {
    extern char __global_base;
    return (uintptr_t)&__global_base;
}

// After the host has put the memory back: the firmware is as at power-on, with the kept regions.
__attribute__((export_name("cp_chip_power_on")))
void cp_chip_power_on(void) {
    wasm_ticks_restart();                          // time.monotonic() and ticks_ms count from this boot
    wasm_set_reset_cause(_carry.kind == CHIP_RESET_DEEP_SLEEP ? 0 : _carry.cause);
    #if CIRCUITPY_RTC
    if (_carry.has_time) {
        wasm_rtc_set_board_time_s(_carry.board_time_s);
    }
    #endif
    wasm_power_on_after_reset(_carry.kind == CHIP_RESET_DEEP_SLEEP);
    uint32_t saved_word = _carry.saved_word;       // (the saved word stays, as a chip's does, till changed: safe mode)
    memset(&_carry, 0, sizeof(_carry));
    _carry.saved_word = saved_word;
    _pending = 0;
}
