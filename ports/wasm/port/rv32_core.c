// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// An RV32IMC interpreter from the RISC-V specifications (see rv32_core.h).  A compressed instruction is expanded to
// the 32-bit instruction the C extension defines it as, then executed as that; reserved compressed encodings, the
// all-zero instruction and RV64/F-only ones are illegal.  M's edge cases as the specification defines them: a
// division by zero gives -1 (all ones) and a remainder of the dividend; the most negative number divided by -1 gives
// itself and a remainder of 0.  CSRs: the read-only counters (cycle, time, instret, and their high halves), one per
// instruction; any other CSR, or a write to a counter, is illegal.
#include "rv32_core.h"

#define SEXT(v, bits) ((int32_t)((uint32_t)(v) << (32 - (bits))) >> (32 - (bits)))

void rv32_reset(rv32_t *c, uint32_t entry) {
    for (int i = 0; i < 32; i++) {
        c->x[i] = 0;
    }
    c->pc = entry;
    c->cycles = 0;
    c->halted = false;
    c->stop_info = 0;
    for (int i = 0; i < 4; i++) {
        c->q[i] = 0;
    }
    c->irq_mask = 0xffffffffu;
    c->irq_pending = 0;
    c->irq_active = false;
}

// ---- 32-bit encodings, for the compressed instructions' expansions ----
static uint32_t enc_r(uint32_t f7, uint32_t rs2, uint32_t rs1, uint32_t f3, uint32_t rd, uint32_t op) {
    return (f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op;
}
static uint32_t enc_i(uint32_t op, uint32_t rd, uint32_t f3, uint32_t rs1, int32_t imm) {
    return (((uint32_t)imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op;
}
static uint32_t enc_s(uint32_t f3, uint32_t rs1, uint32_t rs2, int32_t imm) {
    uint32_t u = (uint32_t)imm;
    return (((u >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((u & 0x1f) << 7) | 0x23;
}
static uint32_t enc_b(uint32_t f3, uint32_t rs1, uint32_t rs2, int32_t imm) {
    uint32_t u = (uint32_t)imm;
    return (((u >> 12) & 1) << 31) | (((u >> 5) & 0x3f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12)
           | (((u >> 1) & 0xf) << 8) | (((u >> 11) & 1) << 7) | 0x63;
}
static uint32_t enc_j(uint32_t rd, int32_t imm) {
    uint32_t u = (uint32_t)imm;
    return (((u >> 20) & 1) << 31) | (((u >> 1) & 0x3ff) << 21) | (((u >> 11) & 1) << 20) | (((u >> 12) & 0xff) << 12)
           | (rd << 7) | 0x6f;
}

#define BIT(v, n) (((v) >> (n)) & 1u)
#define BITS(v, hi, lo) (((v) >> (lo)) & ((1u << ((hi) - (lo) + 1)) - 1u))

// The 32-bit instruction a 16-bit one stands for; 0 when it's illegal (0 is no valid 32-bit instruction).
static uint32_t expand(uint32_t h) {
    uint32_t f3 = BITS(h, 15, 13);
    uint32_t rdp = BITS(h, 4, 2) + 8, rs1p = BITS(h, 9, 7) + 8;
    uint32_t rd = BITS(h, 11, 7), rs2 = BITS(h, 6, 2);
    switch (h & 3) {
        case 0:
            if (f3 == 0) {          // c.addi4spn
                uint32_t imm = (BITS(h, 12, 11) << 4) | (BITS(h, 10, 7) << 6) | (BIT(h, 6) << 2) | (BIT(h, 5) << 3);
                return imm ? enc_i(0x13, rdp, 0, 2, (int32_t)imm) : 0;
            }
            if (f3 == 2 || f3 == 6) {   // c.lw, c.sw
                uint32_t imm = (BITS(h, 12, 10) << 3) | (BIT(h, 6) << 2) | (BIT(h, 5) << 6);
                return f3 == 2 ? enc_i(0x03, rdp, 2, rs1p, (int32_t)imm) : enc_s(2, rs1p, rdp, (int32_t)imm);
            }
            return 0;
        case 1: {
            int32_t imm6 = SEXT((BIT(h, 12) << 5) | BITS(h, 6, 2), 6);
            int32_t jimm = SEXT((BIT(h, 12) << 11) | (BIT(h, 11) << 4) | (BITS(h, 10, 9) << 8) | (BIT(h, 8) << 10)
                | (BIT(h, 7) << 6) | (BIT(h, 6) << 7) | (BITS(h, 5, 3) << 1) | (BIT(h, 2) << 5), 12);
            int32_t bimm = SEXT((BIT(h, 12) << 8) | (BITS(h, 11, 10) << 3) | (BITS(h, 6, 5) << 6) | (BITS(h, 4, 3) << 1)
                | (BIT(h, 2) << 5), 9);
            switch (f3) {
                case 0: return enc_i(0x13, rd, 0, rd, imm6);                // c.addi (c.nop)
                case 1: return enc_j(1, jimm);                               // c.jal (RV32)
                case 2: return enc_i(0x13, rd, 0, 0, imm6);                 // c.li
                case 3:
                    if (rd == 2) {                                           // c.addi16sp
                        int32_t imm = SEXT((BIT(h, 12) << 9) | (BIT(h, 6) << 4) | (BIT(h, 5) << 6) | (BITS(h, 4, 3) << 7)
                            | (BIT(h, 2) << 5), 10);
                        return imm ? enc_i(0x13, 2, 0, 2, imm) : 0;
                    }
                    if (imm6 == 0) {
                        return 0;                                            // (c.lui with 0: reserved)
                    }
                    return ((uint32_t)imm6 << 12) | (rd << 7) | 0x37;        // c.lui
                case 4: {
                    uint32_t f2 = BITS(h, 11, 10);
                    if (f2 == 0 || f2 == 1) {                                // c.srli, c.srai
                        if (BIT(h, 12)) {
                            return 0;                                        // (shamt[5] = 1: RV32 reserved)
                        }
                        return enc_i(0x13, rs1p, 5, rs1p, (int32_t)(BITS(h, 6, 2) | (f2 ? 0x400 : 0)));
                    }
                    if (f2 == 2) {
                        return enc_i(0x13, rs1p, 7, rs1p, imm6);            // c.andi
                    }
                    if (BIT(h, 12)) {
                        return 0;                                            // (c.subw, c.addw: RV64)
                    }
                    switch (BITS(h, 6, 5)) {
                        case 0: return enc_r(0x20, rdp, rs1p, 0, rs1p, 0x33);   // c.sub
                        case 1: return enc_r(0, rdp, rs1p, 4, rs1p, 0x33);      // c.xor
                        case 2: return enc_r(0, rdp, rs1p, 6, rs1p, 0x33);      // c.or
                        default: return enc_r(0, rdp, rs1p, 7, rs1p, 0x33);     // c.and
                    }
                }
                case 5: return enc_j(0, jimm);                               // c.j
                case 6: return enc_b(0, rs1p, 0, bimm);                     // c.beqz
                default: return enc_b(1, rs1p, 0, bimm);                    // c.bnez
            }
        }
        case 2:
            switch (f3) {
                case 0:                                                      // c.slli
                    if (BIT(h, 12)) {
                        return 0;
                    }
                    return enc_i(0x13, rd, 1, rd, (int32_t)rs2);
                case 2: {                                                    // c.lwsp
                    if (rd == 0) {
                        return 0;
                    }
                    uint32_t imm = (BIT(h, 12) << 5) | (BITS(h, 6, 4) << 2) | (BITS(h, 3, 2) << 6);
                    return enc_i(0x03, rd, 2, 2, (int32_t)imm);
                }
                case 4:
                    if (!BIT(h, 12)) {
                        if (rs2 == 0) {                                      // c.jr
                            return rd ? enc_i(0x67, 0, 0, rd, 0) : 0;
                        }
                        return enc_r(0, rs2, 0, 0, rd, 0x33);                // c.mv
                    }
                    if (rd == 0 && rs2 == 0) {
                        return 0x00100073;                                   // c.ebreak
                    }
                    if (rs2 == 0) {
                        return enc_i(0x67, 1, 0, rd, 0);                     // c.jalr
                    }
                    return enc_r(0, rs2, rd, 0, rd, 0x33);                   // c.add
                case 6: {                                                    // c.swsp
                    uint32_t imm = (BITS(h, 12, 9) << 2) | (BITS(h, 8, 7) << 6);
                    return enc_s(2, 2, rs2, (int32_t)imm);
                }
                default:
                    return 0;
            }
        default:
            return 0;
    }
}

static int csr(rv32_t *c, uint32_t ins, uint32_t *value) {
    uint32_t num = ins >> 20, f3 = BITS(ins, 14, 12), rs1 = BITS(ins, 19, 15);
    bool writes = (f3 == 1 || f3 == 5) || rs1 != 0;     // csrrw/csrrwi always; csrrs/c with a nonzero source
    switch (num) {
        case 0xC00: case 0xC01: case 0xC02: *value = (uint32_t)c->cycles; break;
        case 0xC80: case 0xC81: case 0xC82: *value = (uint32_t)(c->cycles >> 32); break;
        default: return RV32_ILLEGAL;
    }
    return writes ? RV32_ILLEGAL : RV32_OK;
}

int rv32_step(rv32_t *c) {
    if (c->halted) {
        return RV32_HALTED;
    }
    // An interrupt, between instructions (PicoRV32): q0 the address to resume at, q1 the interrupts taken (cleared from
    // pending), the handler at the vector with further interrupts held off until retirq.
    uint32_t irqs = c->irq_pending & ~c->irq_mask;
    if (irqs && !c->irq_active) {
        c->q[0] = c->pc;
        c->q[1] = irqs;
        c->irq_pending &= ~irqs;
        c->irq_active = true;
        c->pc = c->irq_vector;
    }
    uint32_t lo, hi, ins, len;
    if (!c->load(c->ctx, c->pc, 2, &lo)) {
        c->stop_info = c->pc;
        return RV32_LOAD_FAULT;
    }
    if ((lo & 3) == 3) {
        if (!c->load(c->ctx, c->pc + 2, 2, &hi)) {
            c->stop_info = c->pc + 2;
            return RV32_LOAD_FAULT;
        }
        ins = lo | (hi << 16);
        len = 4;
    } else {
        ins = expand(lo);
        len = 2;
        if (ins == 0) {
            c->stop_info = lo;
            return RV32_ILLEGAL;
        }
    }
    uint32_t op = ins & 0x7f, rd = BITS(ins, 11, 7), f3 = BITS(ins, 14, 12), f7 = ins >> 25;
    uint32_t a = c->x[BITS(ins, 19, 15)], b = c->x[BITS(ins, 24, 20)];
    int32_t imm_i = (int32_t)ins >> 20;
    uint32_t next = c->pc + len, r = 0;
    bool wr = true;
    switch (op) {
        case 0x37: r = ins & 0xfffff000; break;                                  // lui
        case 0x17: r = c->pc + (ins & 0xfffff000); break;                        // auipc
        case 0x6f: {                                                              // jal
            int32_t imm = ((int32_t)(ins & 0x80000000) >> 11) | (int32_t)(ins & 0xff000) | (int32_t)((ins >> 9) & 0x800)
                | (int32_t)((ins >> 20) & 0x7fe);
            r = next;
            next = c->pc + (uint32_t)imm;
            break;
        }
        case 0x67:                                                                // jalr
            if (f3 != 0) {
                goto illegal;
            }
            r = next;
            next = (a + (uint32_t)imm_i) & ~1u;
            break;
        case 0x63: {                                                              // branches
            int32_t imm = ((int32_t)(ins & 0x80000000) >> 19) | (int32_t)((ins & 0x80) << 4) | (int32_t)((ins >> 20) & 0x7e0)
                | (int32_t)((ins >> 7) & 0x1e);
            bool take;
            switch (f3) {
                case 0: take = a == b; break;
                case 1: take = a != b; break;
                case 4: take = (int32_t)a < (int32_t)b; break;
                case 5: take = (int32_t)a >= (int32_t)b; break;
                case 6: take = a < b; break;
                case 7: take = a >= b; break;
                default: goto illegal;
            }
            if (take) {
                next = c->pc + (uint32_t)imm;
            }
            wr = false;
            break;
        }
        case 0x03: {                                                              // loads
            uint32_t addr = a + (uint32_t)imm_i, v;
            int size = (f3 & 3) == 0 ? 1 : (f3 & 3) == 1 ? 2 : 4;
            if (f3 == 3 || f3 > 5) {
                goto illegal;
            }
            if (!c->load(c->ctx, addr, size, &v)) {
                c->stop_info = addr;
                return RV32_LOAD_FAULT;
            }
            r = f3 == 0 ? (uint32_t)SEXT(v, 8) : f3 == 1 ? (uint32_t)SEXT(v, 16) : v;
            break;
        }
        case 0x23: {                                                              // stores
            int32_t imm = ((int32_t)(ins & 0xfe000000) >> 20) | (int32_t)((ins >> 7) & 0x1f);
            uint32_t addr = a + (uint32_t)imm;
            if (f3 > 2) {
                goto illegal;
            }
            if (!c->store(c->ctx, addr, 1 << f3, b)) {
                c->stop_info = addr;
                return RV32_STORE_FAULT;
            }
            wr = false;
            break;
        }
        case 0x13: {                                                              // op-imm
            uint32_t sh = (uint32_t)imm_i & 31;
            switch (f3) {
                case 0: r = a + (uint32_t)imm_i; break;
                case 1: if (f7 != 0) { goto illegal; } r = a << sh; break;
                case 2: r = (int32_t)a < imm_i; break;
                case 3: r = a < (uint32_t)imm_i; break;
                case 4: r = a ^ (uint32_t)imm_i; break;
                case 5:
                    if (f7 == 0) { r = a >> sh; } else if (f7 == 0x20) { r = (uint32_t)((int32_t)a >> sh); } else { goto illegal; }
                    break;
                case 6: r = a | (uint32_t)imm_i; break;
                default: r = a & (uint32_t)imm_i; break;
            }
            break;
        }
        case 0x33:                                                                // op, M
            if (f7 == 1) {
                int32_t sa = (int32_t)a, sb = (int32_t)b;
                switch (f3) {
                    case 0: r = a * b; break;
                    case 1: r = (uint32_t)(((int64_t)sa * (int64_t)sb) >> 32); break;
                    case 2: r = (uint32_t)(((int64_t)sa * (int64_t)(uint64_t)b) >> 32); break;
                    case 3: r = (uint32_t)(((uint64_t)a * (uint64_t)b) >> 32); break;
                    case 4: r = b == 0 ? 0xffffffffu : (sa == INT32_MIN && sb == -1) ? a : (uint32_t)(sa / sb); break;
                    case 5: r = b == 0 ? 0xffffffffu : a / b; break;
                    case 6: r = b == 0 ? a : (sa == INT32_MIN && sb == -1) ? 0 : (uint32_t)(sa % sb); break;
                    default: r = b == 0 ? a : a % b; break;
                }
            } else if (f7 == 0 || (f7 == 0x20 && (f3 == 0 || f3 == 5))) {
                switch (f3) {
                    case 0: r = f7 ? a - b : a + b; break;
                    case 1: r = a << (b & 31); break;
                    case 2: r = (int32_t)a < (int32_t)b; break;
                    case 3: r = a < b; break;
                    case 4: r = a ^ b; break;
                    case 5: r = f7 ? (uint32_t)((int32_t)a >> (b & 31)) : a >> (b & 31); break;
                    case 6: r = a | b; break;
                    default: r = a & b; break;
                }
            } else {
                goto illegal;
            }
            break;
        case 0x0b:                                                                // PicoRV32's IRQ instructions
            switch ((f7 << 3) | f3) {
                case (0 << 3) | 4: r = c->q[BITS(ins, 19, 15) & 3]; break;                      // getq rd, qs
                case (1 << 3) | 2: c->q[rd & 3] = a; wr = false; break;                          // setq qd, rs
                case (2 << 3) | 0: next = c->q[0]; c->irq_active = false; wr = false; break;      // retirq
                case (3 << 3) | 6: r = c->irq_mask; c->irq_mask = a; break;                      // maskirq rd, rs
                default: goto illegal;
            }
            break;
        case 0x0f:                                                                // fence, fence.i
            if (f3 > 1) {
                goto illegal;
            }
            wr = false;
            break;
        case 0x73:                                                                // system
            if (f3 == 0) {
                if (ins == 0x00000073) {
                    return RV32_ECALL;
                }
                if (ins == 0x00100073) {
                    return RV32_EBREAK;
                }
                if (ins == 0x10500073) {                                          // wfi: a hint, nothing to wait on
                    wr = false;
                    break;
                }
                goto illegal;
            }
            if (f3 == 4) {
                goto illegal;
            }
            if (csr(c, ins, &r) != RV32_OK) {
                goto illegal;
            }
            break;
        default:
            goto illegal;
    }
    if (wr && rd != 0) {
        c->x[rd] = r;
    }
    if (next & 1) {
        c->stop_info = next;
        return RV32_MISALIGNED;
    }
    c->pc = next;
    c->cycles++;
    return RV32_OK;
illegal:
    c->stop_info = ins;
    return RV32_ILLEGAL;
}

int rv32_run(rv32_t *c, uint32_t max) {
    while (max--) {
        int r = rv32_step(c);
        if (r != RV32_OK) {
            return r;
        }
    }
    return RV32_OK;
}
