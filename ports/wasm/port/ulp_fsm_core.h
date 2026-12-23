// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP32-S2's ULP-FSM co-processor's instruction set, interpreted: from Espressif's ESP32-S2 Technical Reference
// Manual (v1.3, §1.5) and ESP-IDF at the commit CircuitPython 10.3.2 pinned (2b900d12, the same in 11.0.1's cb733171: components/ulp/ulp_fsm/include/
// esp32s2/ulp.h's instruction fields and I_ macros; docs/en/api-reference/system/ulp_instruction_set.rst), where those
// disagree settled by ESP-IDF's FSM hardware tests (components/ulp/test_apps/ulp_fsm).  Plain C, for the firmware and a
// native harness; memory (RTC slow memory, in 32-bit words) and the peripheral registers (by word address from
// DR_REG_RTCCNTL_BASE) are the embedder's.
#pragma once
#include <stdbool.h>
#include <stdint.h>

enum {
    FSM_OK = 0,
    FSM_HALT,           // HALT: the program ends; the ULP timer starts it again after its period
    FSM_UNMODELLED,     // an instruction the simulator doesn't model (I2C, ADC, TSENS): stop_info, its opcode
    FSM_ILLEGAL,        // an opcode the S2 hasn't (stop_info: the instruction)
    FSM_MEM_FAULT,      // a memory word out of range (stop_info: the word address)
};

typedef struct ulp_fsm {
    uint16_t r[4];
    uint16_t pc;            // in 32-bit words
    uint8_t stage;          // the stage count register
    bool zero, overflow;    // the ALU flags
    int16_t st_offset;      // the automatic storage mode's offset (STO), in words
    uint32_t st_count;      // automatic stores since STO (odd: the low half next)
    uint64_t cycles;
    uint32_t wakes;         // WAKE instructions executed (the embedder raises the interrupt)
    uint32_t stop_info;
    void *ctx;
    bool (*load)(void *ctx, uint32_t word, uint32_t *value);
    bool (*store)(void *ctx, uint32_t word, uint32_t value);
    uint32_t (*reg_read)(void *ctx, uint32_t word);         // a peripheral register (word address from RTC_CNTL)
    void (*reg_write)(void *ctx, uint32_t word, uint32_t value);
    void (*wake)(void *ctx);                                 // WAKE: the embedder interrupts or wakes the main CPU
} ulp_fsm_t;

void ulp_fsm_reset(ulp_fsm_t *f, uint16_t entry);
int ulp_fsm_step(ulp_fsm_t *f);
int ulp_fsm_run(ulp_fsm_t *f, uint32_t max);
