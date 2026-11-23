// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP32-S2's ULP-RISC-V co-processor for the simulator (port/ulp_sim.c): its RTC slow memory, shared with the main
// CPU (memorymap), and the main CPU's side of it, which the espulp chip layer's stand-ins call.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define WASM_RTC_SLOW_MEM_SIZE 8192     // (the S2's RTC slow memory)
extern uint8_t wasm_rtc_slow_mem[WASM_RTC_SLOW_MEM_SIZE];

void wasm_ulp_load(const uint8_t *program, size_t len);  // into RTC slow memory from 0
void wasm_ulp_start(void);
void wasm_ulp_start_fsm(uint32_t entry);  // the FSM co-processor from its entry (in words)              // reset at 0 and run; the ULP timer restarts it after each halt
void wasm_ulp_stop(void);               // halted from the main CPU, the timer stopped
void wasm_ulp_set_period(uint32_t us);  // the wake-up period
bool wasm_ulp_running(void);
uint32_t wasm_ulp_trapped(void);        // why the core trapped (rv32_core.h's reasons), 0 if it hasn't
uint32_t wasm_ulp_take_wake(void);      // RTC_CNTL_SW_CPU_INT raised since last asked (the co-processor woke the main CPU)
void wasm_ulp_task(void);               // the background task: the co-processor's time at its clock
// The RTC registers by the main CPU's addresses (ESP-IDF's register macros in the espulp build): the same registers the
// co-processor reaches through its window.
uint32_t wasm_rtc_reg_read(uint32_t addr);
void wasm_rtc_reg_write(uint32_t addr, uint32_t value);
// The main CPU's RTC interrupt handler for status bits st (port/espulp_sim.c's, rtc_isr_register).
void wasm_rtc_isr_dispatch(uint32_t st);
extern bool wasm_ulp_wakeup_enabled;        // esp_sleep_enable_ulp_wakeup was called
