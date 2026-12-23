// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// An RV32IMC interpreter, written from the RISC-V specifications (the unprivileged ISA: RV32I, M, C, and the Zicsr
// counter reads), for the simulator's ULP-RISC-V co-processor (espulp).  Plain C with no CircuitPython dependencies,
// so it runs both in the firmware and under sim_tests/riscv's native harness, which checks it with the official
// riscv-tests suites (rv32ui, rv32um, rv32uc).  Memory is the embedder's, through two callbacks.
#pragma once
#include <stdbool.h>
#include <stdint.h>

// Why the core stopped (rv32_step's result; RV32_OK: it executed one instruction and goes on).
enum {
    RV32_OK = 0,
    RV32_ECALL,         // an ecall (the embedder decides what it means)
    RV32_EBREAK,        // an ebreak or c.ebreak
    RV32_ILLEGAL,       // an instruction this core doesn't have (stop_info: the instruction)
    RV32_LOAD_FAULT,    // the embedder refused a load (stop_info: the address)
    RV32_STORE_FAULT,   // the embedder refused a store (stop_info: the address)
    RV32_MISALIGNED,    // a jump or branch target not 2-byte aligned (stop_info: the target)
    RV32_HALTED,        // the embedder halted the core (rv32_t.halted)
};

typedef struct rv32 {
    uint32_t x[32];         // x0 reads as 0 however it's written
    uint32_t pc;
    uint64_t cycles;        // instructions executed (the cycle and instret counters: one cycle each)
    bool halted;            // set by the embedder (a store to a control register) to stop the core
    // PicoRV32's interrupt extension, which the ULP-RISC-V has (ESP-IDF's ulp_riscv_interrupt_ops.h; PicoRV32's README,
    // "Custom Instructions for IRQ Handling"): the q registers; the mask (a set bit masks that interrupt; all set at
    // reset); the pending interrupts (the embedder sets bits); whether a handler is running (no nesting); the vector.
    uint32_t q[4];
    uint32_t irq_mask, irq_pending, irq_vector;
    bool irq_active;
    uint32_t stop_info;
    void *ctx;              // the embedder's
    // A load of size 1, 2 or 4 bytes (unsigned, zero-extended); return false to refuse it.
    bool (*load)(void *ctx, uint32_t addr, int size, uint32_t *value);
    // A store of size 1, 2 or 4 bytes; return false to refuse it.
    bool (*store)(void *ctx, uint32_t addr, int size, uint32_t value);
} rv32_t;

// Reset: registers 0, the pc at entry.
void rv32_reset(rv32_t *c, uint32_t entry);
// Execute one instruction; RV32_OK, or why it stopped (the pc is left at the instruction that stopped it).
int rv32_step(rv32_t *c);
// Execute up to max instructions; RV32_OK when they ran, else why it stopped.
int rv32_run(rv32_t *c, uint32_t max);
