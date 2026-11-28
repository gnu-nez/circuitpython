// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// port/chip_reset.h — a chip reset (D36): the kinds, as CircuitPython's reset reasons.
#pragma once
#include <stdint.h>
#define CHIP_RESET_SOFTWARE   1    // microcontroller.reset()
#define CHIP_RESET_BUTTON     2    // the board's RESET button (the host's cp_hard_reset)
#define CHIP_RESET_WATCHDOG   3    // a watchdog in RESET mode not fed in time
#define CHIP_RESET_DEEP_SLEEP 4    // a deep-sleep wake on battery (over USB CircuitPython only pretends to sleep)
// The chip's rules (chips/<chip>/chip.h): whether sleep_memory (and RTC memory) survives a kind, and the RTC's time.
#define CHIP_RTC_TIME_RESTARTS  0  // back to 2000-01-01 at every boot (SAMD's rtc_init, RP2's always-on timer)
#define CHIP_RTC_TIME_CONTINUES 1  // goes on where the RTC domain is kept (an ESP32-S2's)
#define CHIP_RTC_OFFSET_KEPT    2  // the offset kept in RAM that survives a reset, the ticks again from 0 (the nRF's)
void wasm_chip_reset_begin(uint8_t kind, uint8_t cause);
