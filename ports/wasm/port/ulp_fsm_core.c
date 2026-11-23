// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP32-S2's ULP-FSM instruction set (see ulp_fsm_core.h for the sources).  Settled where the sources disagree:
//   * ST's registers: bits 1:0 hold the value register, 3:2 the address register, as ESP-IDF's I_ST_MANUAL encodes them
//     and its hardware tests check (I_ST(R2, R3, 2) stores r2 at mem[r3 + 2]); the TRM's figure 1.5-5 has them swapped.
//   * LD's rd_upper: 1 the high half-word, 0 the low (TRM §1.5.2.3 and ESP-IDF's macro code; the header's comments are
//     inverted).
//   * The overflow flag: only ADD and SUB set or clear it, every ALU operation the zero flag (TRM §1.5.2.1); its exact
//     condition isn't given: here ADD's carry out of bit 15 and SUB's borrow (an assumption, recorded).
// Timing: each instruction 4 cycles of the 8 MHz RTC_FAST_CLK (the docs' fetch-and-execute counts vary between 2 and 6
// and between sources), WAIT its own count more: an approximation, recorded.
#include "ulp_fsm_core.h"

#define F(v, hi, lo) (((v) >> (lo)) & ((1u << ((hi) - (lo) + 1)) - 1u))

void ulp_fsm_reset(ulp_fsm_t *f, uint16_t entry) {
    for (int i = 0; i < 4; i++) {
        f->r[i] = 0;
    }
    f->pc = entry;
    f->stage = 0;
    f->zero = f->overflow = false;
    f->st_offset = 0;
    f->st_count = 0;
    f->cycles = 0;
    f->wakes = 0;
    f->stop_info = 0;
}

static int16_t sext11(uint32_t v) {
    return (int16_t)((int32_t)(v << 21) >> 21);
}

static uint32_t mask_bits(uint32_t low, uint32_t high) {
    if (high < low) {
        return 0;
    }
    uint32_t n = high - low + 1;
    return (n >= 32 ? 0xffffffffu : ((1u << n) - 1u)) << low;
}

static int store_half(ulp_fsm_t *f, uint32_t word, bool upper, uint16_t half) {
    uint32_t v;
    if (!f->load(f->ctx, word, &v)) {
        f->stop_info = word;
        return FSM_MEM_FAULT;
    }
    v = upper ? (v & 0x0000ffffu) | ((uint32_t)half << 16) : (v & 0xffff0000u) | half;
    if (!f->store(f->ctx, word, v)) {
        f->stop_info = word;
        return FSM_MEM_FAULT;
    }
    return FSM_OK;
}

int ulp_fsm_step(ulp_fsm_t *f) {
    uint32_t ins;
    if (!f->load(f->ctx, f->pc, &ins)) {
        f->stop_info = f->pc;
        return FSM_MEM_FAULT;
    }
    uint32_t op = ins >> 28;
    uint16_t next = (uint16_t)(f->pc + 1);
    f->cycles += 4;
    switch (op) {
        case 1: {                                               // REG_WR: REG[addr][high:low] = data (8 bits)
            uint32_t addr = F(ins, 9, 0), data = F(ins, 17, 10), low = F(ins, 22, 18), high = F(ins, 27, 23);
            uint32_t m = mask_bits(low, high), v = f->reg_read(f->ctx, addr);
            f->reg_write(f->ctx, addr, (v & ~m) | ((data << low) & m));
            break;
        }
        case 2: {                                               // REG_RD: R0 = REG[addr][high:low], at most 16 bits
            uint32_t addr = F(ins, 9, 0), low = F(ins, 22, 18), high = F(ins, 27, 23);
            if (high >= low + 16) {
                high = low + 15;
            }
            f->r[0] = (uint16_t)((f->reg_read(f->ctx, addr) & mask_bits(low, high)) >> low);
            break;
        }
        case 4:                                                 // WAIT (DELAY)
            f->cycles += F(ins, 15, 0);
            break;
        case 3: case 5: case 10:                                // I2C, ADC, TSENS: not modelled
            f->stop_info = op;
            return FSM_UNMODELLED;
        case 6: {                                               // ST
            uint32_t sub = F(ins, 27, 25), dreg = F(ins, 1, 0), sreg = F(ins, 3, 2), label = F(ins, 5, 4);
            uint32_t upper = F(ins, 6, 6), way = F(ins, 8, 7);
            int16_t offset = sext11(F(ins, 20, 10));
            uint16_t val = f->r[dreg];
            uint32_t full = ((uint32_t)(f->pc & 0x7ff) << 21) | (label << 16) | val;
            uint16_t labelled = (uint16_t)((label << 14) | (val & 0x3fff));
            if (sub == 3) {                                     // STO: the automatic mode's offset
                f->st_offset = offset;
                f->st_count = 0;
                break;
            }
            if (sub == 4) {                                     // manual storage mode
                uint32_t word = (uint32_t)(f->r[sreg] + offset) & 0xffffu;
                int r;
                if (way == 0) {
                    r = f->store(f->ctx, word, full) ? FSM_OK : FSM_MEM_FAULT;
                    f->stop_info = word;
                } else {
                    r = store_half(f, word, upper, way == 1 ? labelled : val);
                }
                if (r != FSM_OK) {
                    return r;
                }
                break;
            }
            if (sub == 1) {                                     // automatic storage mode (STI, STI32)
                uint32_t word = (uint32_t)(f->r[sreg] + f->st_offset) & 0xffffu;
                int r;
                if (way == 0) {
                    r = f->store(f->ctx, word, full) ? FSM_OK : FSM_MEM_FAULT;
                    f->stop_info = word;
                    f->st_offset++;
                } else {
                    f->st_count++;
                    bool hi = (f->st_count & 1) == 0;           // the 1st, 3rd, ... the low half; the 2nd, 4th, ... high
                    r = store_half(f, word, hi, way == 1 ? labelled : val);
                    if (hi) {
                        f->st_offset++;
                    }
                }
                if (r != FSM_OK) {
                    return r;
                }
                break;
            }
            f->stop_info = ins;
            return FSM_ILLEGAL;
        }
        case 7: {                                               // ALU
            uint32_t type = F(ins, 27, 26), sel = F(ins, 24, 21), d = F(ins, 1, 0), s = F(ins, 3, 2);
            if (type == 2) {                                    // the stage count register
                uint8_t imm = (uint8_t)F(ins, 11, 4);
                if (sel == 0) {
                    f->stage = (uint8_t)(f->stage + imm);
                } else if (sel == 1) {
                    f->stage = (uint8_t)(f->stage - imm);
                } else if (sel == 2) {
                    f->stage = 0;
                } else {
                    f->stop_info = ins;
                    return FSM_ILLEGAL;
                }
                break;
            }
            if (type > 1) {
                f->stop_info = ins;
                return FSM_ILLEGAL;
            }
            uint32_t a = f->r[s], b = type == 0 ? f->r[F(ins, 5, 4)] : F(ins, 19, 4), res;
            switch (sel) {
                case 0: res = a + b; f->overflow = res > 0xffffu; break;
                case 1: res = a - b; f->overflow = a < b; break;
                case 2: res = a & b; break;
                case 3: res = a | b; break;
                case 4: res = type == 0 ? a : b; break;         // MOVE: Rdst = Rsrc1, or the immediate
                case 5: res = b >= 32 ? 0 : a << b; break;
                case 6: res = b >= 32 ? 0 : a >> b; break;
                default: f->stop_info = ins; return FSM_ILLEGAL;
            }
            f->r[d] = (uint16_t)res;
            f->zero = (uint16_t)res == 0;
            f->cycles -= 2;                                     // (fetch after an ALU instruction: 2 cycles)
            break;
        }
        case 8: {                                               // branches
            uint32_t sub = F(ins, 27, 26);
            if (sub == 1) {                                     // JUMP: absolute, unconditional or on a flag
                uint32_t type = F(ins, 24, 22);
                uint16_t target = F(ins, 21, 21) ? f->r[F(ins, 1, 0)] : (uint16_t)F(ins, 12, 2);
                if (type == 0 || (type == 1 && f->zero) || (type == 2 && f->overflow)) {
                    next = target;
                } else if (type > 2) {
                    f->stop_info = ins;
                    return FSM_ILLEGAL;
                }
            } else if (sub == 0 || sub == 2) {                  // JUMPR (R0), JUMPS (the stage count): relative
                uint32_t thr = F(ins, 15, 0), cond = F(ins, 17, 16), step = F(ins, 24, 18);
                bool neg = F(ins, 25, 25);
                bool take;
                if (sub == 0) {
                    uint32_t r0 = f->r[0];
                    take = cond == 0 ? r0 < thr : cond == 1 ? r0 > thr : cond == 2 ? r0 == thr : false;
                } else {
                    uint32_t sc = f->stage;
                    take = cond == 0 ? sc < thr : cond == 1 ? sc >= thr : sc <= thr;
                }
                if (take) {
                    next = (uint16_t)(neg ? f->pc - step : f->pc + step);
                }
            } else {
                f->stop_info = ins;
                return FSM_ILLEGAL;
            }
            f->cycles -= 2;                                     // (fetch after a branch: 2 cycles)
            break;
        }
        case 9:                                                 // END: WAKE (bit 0), or SLEEP
            if (F(ins, 27, 26) == 0 && (ins & 1)) {
                f->wakes++;
                if (f->wake) {
                    f->wake(f->ctx);
                }
            }
            break;
        case 11:                                                // HALT
            return FSM_HALT;
        case 13: {                                              // LD: the low (rd_upper 0) or high (1) half-word
            uint32_t word = (uint32_t)(f->r[F(ins, 3, 2)] + sext11(F(ins, 20, 10))) & 0xffffu, v;
            if (!f->load(f->ctx, word, &v)) {
                f->stop_info = word;
                return FSM_MEM_FAULT;
            }
            f->r[F(ins, 1, 0)] = (uint16_t)(F(ins, 27, 27) ? v >> 16 : v);
            break;
        }
        default:
            f->stop_info = ins;
            return FSM_ILLEGAL;
    }
    f->pc = next & 0x7ff;
    return FSM_OK;
}

int ulp_fsm_run(ulp_fsm_t *f, uint32_t max) {
    while (max--) {
        int r = ulp_fsm_step(f);
        if (r != FSM_OK) {
            return r;
        }
    }
    return FSM_OK;
}
