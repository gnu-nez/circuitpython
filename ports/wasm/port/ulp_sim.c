// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP32-S2's ULP-RISC-V co-processor for the simulator (espulp), on the RV32IMC interpreter (port/rv32_core.c),
// as ESP-IDF at the commit CircuitPython 10.3.2 pinned (2b900d12, the same in 11.0.1's cb733171) defines it:
//   * its memory: the 8 KB of RTC slow memory from address 0 (components/ulp/ld/ulp_riscv.ld), the same bytes the main
//     CPU and memorymap see at SOC_RTC_DATA_LOW (wasm_rtc_slow_mem);
//   * the peripheral window ESP-IDF's RISCV_REG_CONV maps the S2's RTC registers into (ulp_riscv_register_ops.h):
//     RTC_CNTL (0x3f408000) at 0x8000, RTCIO (0x3f408400) at 0xA400, SENS (0x3f408800) at 0xC800;
//   * halting (ulp_riscv_utils.c: COCPU_DONE | COCPU_SHUT_RESET_EN in RTC_CNTL_COCPU_CTRL_REG, +0x100): the core
//     stops, and if the ULP timer runs (RTC_CNTL_ULP_CP_SLP_TIMER_EN, bit 31 of +0xF8) it starts again at the reset
//     vector after the wake-up period; waking the main CPU: RTC_CNTL_SW_CPU_INT, bit 0 of RTC_CNTL_STATE0_REG (+0x18);
//   * RTC GPIO (components/soc/esp32s2/register/soc/rtc_io_reg.h; ulp_riscv_gpio.h): OUT +0x0 (W1TS +0x4, W1TC +0x8),
//     ENABLE +0xC (W1TS +0x10, W1TC +0x14), IN +0x24, the pins from bit 10 in each; RTC GPIO n is GPIO n (0-21) on the
//     S2, driven and read through the port's pin slots, as digitalio's are;
//   * its clock (ulp_riscv_cpu_freq_shared.h): 17/2 cycles a microsecond on the S2, one instruction a cycle.
// SENS and the RTC_CNTL registers not named above keep what's written (ADC, touch, temperature aren't modelled).
#include <string.h>
#include <time.h>
#include "py/mphal.h"
#include "port/rv32_core.h"
#include "port/ulp_fsm_core.h"
#include "port/port_memory.h"
#include "port/ffi_imports.h"
#include "port/hw_imports.h"
#include "port/constants.h"
#include "port/hal.h"
#include "port/ulp_sim.h"

uint8_t wasm_rtc_slow_mem[WASM_RTC_SLOW_MEM_SIZE];

#define CNTL_STATE0       0x18
#define CNTL_SW_CPU_INT   (1u << 0)
#define CNTL_INT_ENA      0x40
#define CNTL_INT_RAW      0x44
#define CNTL_INT_ST       0x48
#define CNTL_COCPU_INT    (1u << 13)
#define CNTL_ULP_CP_INT   (1u << 5)       // (the FSM's interrupt: RTC_CNTL_ULP_CP_INT_ENA/RAW/ST, bit 5)
#define CNTL_PC_INIT      0x7FFu          // (RTC_CNTL_ULP_CP_TIMER_REG's PC_INIT: the FSM's entry, in words)
#define CNTL_ULP_TIMER    0xF8
#define CNTL_TIMER_EN     (1u << 31)
#define CNTL_COCPU_CTRL   0x100
#define CNTL_COCPU_DONE   (1u << 25)
#define CNTL_SHUT_RESET   (1u << 22)
#define IO_OUT            0x00
#define IO_OUT_W1TS       0x04
#define IO_OUT_W1TC       0x08
#define IO_ENABLE         0x0C
#define IO_ENABLE_W1TS    0x10
#define IO_ENABLE_W1TC    0x14
#define IO_IN             0x24
#define IO_SHIFT          10
#define RTC_GPIOS         22

static uint32_t cntl[0x400 / 4], rtcio[0x400 / 4], sens[0x400 / 4];

// The RTC domain's memory and registers: kept through a chip reset as sleep_memory is (port/chip_reset.c).
void wasm_ulp_keep_regions(void (*keep)(const void *, size_t)) {
    keep(wasm_rtc_slow_mem, sizeof(wasm_rtc_slow_mem));
    keep(cntl, sizeof(cntl));
    keep(rtcio, sizeof(rtcio));
    keep(sens, sizeof(sens));
}
static rv32_t core;
// The FSM co-processor (port/ulp_fsm_core.c: ESP-IDF's hardware tests check it, sim_tests/ulp_fsm): the same RTC slow
// memory in words; REG_RD/REG_WR by word address from RTC_CNTL (0x3f408000), through the register model the main CPU and
// RISC-V share; WAKE raising RTC_CNTL_ULP_CP_INT (bit 5); 8 MHz.  When the timer starts it again it begins at PC_INIT,
// its registers and stage count kept (the TRM doesn't say; an assumption, recorded).
static ulp_fsm_t fsm;
static bool use_fsm = false;
static bool running = false;        // started by the main CPU (wasm_ulp_start), until it halts it
static bool executing = false;      // the core between its start and its halt
static uint32_t period_us = 0;      // the ULP timer's wake-up period
static uint64_t restart_at_us = 0;  // when the timer starts it again
static uint64_t last_us = 0;
static uint32_t woke_main = 0;      // SW_CPU_INT raised since the main CPU last asked
static uint32_t trapped = 0;        // why the core trapped (rv32_core.h's reasons), 0 if it hasn't

// The board's clock, as port_get_raw_ticks reads it (port/wasi_mphal.c: the WASI monotonic clock behind time.monotonic).
static uint64_t now_us(void) {
    struct timespec tv;
    clock_gettime(CLOCK_MONOTONIC, &tv);
    return (uint64_t)tv.tv_sec * 1000000u + (uint64_t)tv.tv_nsec / 1000u;
}

// The RTC GPIO outputs onto the board's pins: a pin enabled as an output takes its OUT bit.
static void drive_pins(void) {
    uint32_t out = rtcio[IO_OUT / 4] >> IO_SHIFT, en = rtcio[IO_ENABLE / 4] >> IO_SHIFT;
    for (uint8_t n = 0; n < RTC_GPIOS; n++) {
        if (!(en & (1u << n))) {
            continue;
        }
        uint8_t *slot = gpio_slot(n);
        uint8_t v = (out >> n) & 1;
        bool changed = slot[GPIO_VALUE] != v || slot[GPIO_DIRECTION] != HAL_DIR_OUTPUT;
        slot[GPIO_DIRECTION] = HAL_DIR_OUTPUT;
        slot[GPIO_VALUE] = v;
        if (changed) {
            ffi_notify(NOTIFY_PIN_CHANGED, n, v, NOTIFY_DRIVEN);
        }
    }
}

static uint32_t read_pins(void) {
    uint32_t v = 0;
    for (uint8_t n = 0; n < RTC_GPIOS; n++) {
        uint8_t *slot = gpio_slot(n);
        if (slot[GPIO_DIRECTION] == HAL_DIR_INPUT) {
            hw_pin_update(n);
        }
        v |= (uint32_t)(slot[GPIO_VALUE] & 1) << n;
    }
    return v << IO_SHIFT;
}

static bool reg_load(uint32_t addr, uint32_t *value) {
    if (addr >= 0x8000 && addr < 0x8400) {
        *value = cntl[(addr - 0x8000) / 4];
    } else if (addr >= 0xA400 && addr < 0xA800) {
        uint32_t off = addr - 0xA400;
        *value = off == IO_IN ? read_pins() : rtcio[off / 4];
    } else if (addr >= 0xC800 && addr < 0xCC00) {
        *value = sens[(addr - 0xC800) / 4];
    } else {
        return false;
    }
    return true;
}

static void raise_int(uint32_t bit) {
    cntl[CNTL_INT_RAW / 4] |= bit;
    if (cntl[CNTL_INT_ENA / 4] & bit) {
        cntl[CNTL_INT_ST / 4] |= bit;
        wasm_rtc_isr_dispatch(bit);
        cntl[CNTL_INT_ST / 4] &= ~bit;
    }
}

static void halt_core(void) {
    executing = false;
    if (cntl[CNTL_ULP_TIMER / 4] & CNTL_TIMER_EN) {
        restart_at_us = now_us() + period_us;
    }
}

static bool reg_store(uint32_t addr, uint32_t value) {
    if (addr >= 0x8000 && addr < 0x8400) {
        uint32_t off = addr - 0x8000;
        cntl[off / 4] = value;
        if (off == CNTL_STATE0 && (value & CNTL_SW_CPU_INT)) {
            // The co-processor wakes the main CPU (ulp_riscv_wakeup_main_processor): its COCPU interrupt, raw, then
            // status if enabled, the registered handler run, the status cleared as ESP-IDF's RTC interrupt handling does.
            // (That SW_CPU_INT raises COCPU_INT is how CircuitPython's ULPAlarm uses it; Espressif's manual unread.)
            woke_main |= CNTL_SW_CPU_INT;
            cntl[off / 4] &= ~CNTL_SW_CPU_INT;
            cntl[CNTL_INT_RAW / 4] |= CNTL_COCPU_INT;
            if (cntl[CNTL_INT_ENA / 4] & CNTL_COCPU_INT) {
                cntl[CNTL_INT_ST / 4] |= CNTL_COCPU_INT;
                wasm_rtc_isr_dispatch(CNTL_COCPU_INT);
                cntl[CNTL_INT_ST / 4] &= ~CNTL_COCPU_INT;
            }
        }
        if (off == CNTL_COCPU_CTRL && (value & CNTL_COCPU_DONE) && (value & CNTL_SHUT_RESET)) {
            core.halted = true;         // (ulp_riscv_halt: the core stops where it is)
        }
    } else if (addr >= 0xA400 && addr < 0xA800) {
        uint32_t off = addr - 0xA400, *r = rtcio;
        switch (off) {
            case IO_OUT_W1TS: r[IO_OUT / 4] |= value; break;
            case IO_OUT_W1TC: r[IO_OUT / 4] &= ~value; break;
            case IO_ENABLE_W1TS: r[IO_ENABLE / 4] |= value; break;
            case IO_ENABLE_W1TC: {
                uint32_t gone = (r[IO_ENABLE / 4] & value) >> IO_SHIFT;
                r[IO_ENABLE / 4] &= ~value;
                for (uint8_t n = 0; n < RTC_GPIOS; n++) {
                    if (gone & (1u << n)) {
                        gpio_slot(n)[GPIO_DIRECTION] = HAL_DIR_INPUT;
                    }
                }
                break;
            }
            case IO_IN: break;
            default: r[off / 4] = value; break;
        }
        drive_pins();
    } else if (addr >= 0xC800 && addr < 0xCC00) {
        sens[(addr - 0xC800) / 4] = value;
    } else {
        return false;
    }
    return true;
}

static bool load(void *ctx, uint32_t addr, int size, uint32_t *value) {
    (void)ctx;
    if (addr + (uint32_t)size <= WASM_RTC_SLOW_MEM_SIZE) {
        uint32_t v = 0;
        for (int i = 0; i < size; i++) {
            v |= (uint32_t)wasm_rtc_slow_mem[addr + i] << (8 * i);
        }
        *value = v;
        return true;
    }
    return size == 4 && (addr & 3) == 0 && reg_load(addr, value);
}

static bool store(void *ctx, uint32_t addr, int size, uint32_t value) {
    (void)ctx;
    if (addr + (uint32_t)size <= WASM_RTC_SLOW_MEM_SIZE) {
        for (int i = 0; i < size; i++) {
            wasm_rtc_slow_mem[addr + i] = (uint8_t)(value >> (8 * i));
        }
        return true;
    }
    return size == 4 && (addr & 3) == 0 && reg_store(addr, value);
}

// The main CPU's view of the same registers, by its own addresses (0x3f408000 RTC_CNTL, 0x3f408400 RTCIO, 0x3f408800
// SENS): ESP-IDF's register macros, in the espulp build's stand-in headers, come here, so both CPUs share one set of
// registers, as on the chip.  The address is converted as the co-processor's are (ESP-IDF's RISCV_REG_CONV).
static uint32_t conv(uint32_t addr) {
    return (((addr & 0xffff) << 3) & 0xe000) | (addr & 0x1fff) | 0x8000;
}

uint32_t wasm_rtc_reg_read(uint32_t addr) {
    uint32_t v = 0;
    return reg_load(conv(addr) & ~3u, &v) ? v : 0;
}

void wasm_rtc_reg_write(uint32_t addr, uint32_t value) {
    reg_store(conv(addr) & ~3u, value);
}

static bool fsm_load(void *c, uint32_t w, uint32_t *v) {
    (void)c;
    return load(NULL, w * 4, 4, v);
}
static bool fsm_store(void *c, uint32_t w, uint32_t v) {
    (void)c;
    return w * 4 + 4 <= WASM_RTC_SLOW_MEM_SIZE && store(NULL, w * 4, 4, v);
}
static uint32_t fsm_reg_read(void *c, uint32_t w) {
    (void)c;
    return wasm_rtc_reg_read(0x3f408000u + w * 4);
}
static void fsm_reg_write(void *c, uint32_t w, uint32_t v) {
    (void)c;
    wasm_rtc_reg_write(0x3f408000u + w * 4, v);
}
static void fsm_wake(void *c) {
    (void)c;
    woke_main |= 1;
    raise_int(CNTL_ULP_CP_INT);
}

// The FSM from its entry (ulp_run: in words; RTC_CNTL_ULP_CP_TIMER_REG's PC_INIT), the ULP timer restarting it there.
void wasm_ulp_start_fsm(uint32_t entry) {
    fsm = (ulp_fsm_t) { .load = fsm_load, .store = fsm_store, .reg_read = fsm_reg_read, .reg_write = fsm_reg_write, .wake = fsm_wake };
    ulp_fsm_reset(&fsm, (uint16_t)entry);
    use_fsm = true;
    cntl[CNTL_ULP_TIMER / 4] = (cntl[CNTL_ULP_TIMER / 4] & ~CNTL_PC_INIT) | (entry & CNTL_PC_INIT) | CNTL_TIMER_EN;
    running = executing = true;
    trapped = 0;
    last_us = now_us();
}

void wasm_ulp_load(const uint8_t *program, size_t len) {
    memcpy(wasm_rtc_slow_mem, program, len < sizeof(wasm_rtc_slow_mem) ? len : sizeof(wasm_rtc_slow_mem));
}

void wasm_ulp_start(void) {
    use_fsm = false;
    core = (rv32_t) { .load = load, .store = store };
    rv32_reset(&core, 0);
    core.irq_vector = 0x10;
    cntl[CNTL_COCPU_CTRL / 4] &= ~(CNTL_COCPU_DONE | CNTL_SHUT_RESET);
    cntl[CNTL_ULP_TIMER / 4] |= CNTL_TIMER_EN;
    running = executing = true;
    trapped = 0;
    last_us = now_us();
}

void wasm_ulp_stop(void) {
    running = executing = false;
    cntl[CNTL_ULP_TIMER / 4] &= ~CNTL_TIMER_EN;
}

void wasm_ulp_set_period(uint32_t us) {
    period_us = us;
}

bool wasm_ulp_running(void) {
    return running;
}

uint32_t wasm_ulp_trapped(void) {
    return trapped;
}

uint32_t wasm_ulp_take_wake(void) {
    uint32_t w = woke_main;
    woke_main = 0;
    return w;
}

// The co-processor's time since the last run, at its clock (capped per call, so the main VM keeps its frames).
void wasm_ulp_task(void) {
    if (!running) {
        return;
    }
    uint64_t now = now_us();
    if (!executing) {
        if ((cntl[CNTL_ULP_TIMER / 4] & CNTL_TIMER_EN) && now >= restart_at_us) {
            if (use_fsm) {
                fsm.pc = (uint16_t)(cntl[CNTL_ULP_TIMER / 4] & CNTL_PC_INIT);
            } else {
                rv32_reset(&core, 0);
                core.irq_vector = 0x10;
            }
            executing = true;
            last_us = now;
        }
        return;
    }
    if (use_fsm) {
        uint64_t until = fsm.cycles + (now - last_us) * 8;     // (8 MHz RTC_FAST_CLK)
        last_us = now;
        if (until - fsm.cycles > 1600000) {
            until = fsm.cycles + 1600000;
        }
        while (fsm.cycles < until) {
            int r = ulp_fsm_step(&fsm);
            if (r == FSM_OK) {
                continue;
            }
            if (r == FSM_HALT) {
                halt_core();
            } else {
                executing = false;
                trapped = 0x100u | (uint32_t)r;     // (an FSM stop: 0x100 | ulp_fsm_core.h's reason)
            }
            break;
        }
        return;
    }
    uint64_t budget = (now - last_us) * 17 / 2;
    last_us = now;
    if (budget > 200000) {
        budget = 200000;
    }
    while (budget--) {
        int r = rv32_step(&core);
        if (r == RV32_OK) {
            continue;
        }
        if (r == RV32_HALTED) {
            halt_core();                // (ulp_riscv_halt: the timer starts it again after its period)
        } else {
            // A fault or an illegal instruction: the chip's core traps (ESP-IDF's COCPU_TRAP interrupt, ulp_riscv.c);
            // whether its timer restarts a trapped core isn't modelled: it stays stopped, the trap recorded.
            executing = false;
            trapped = (uint32_t)r;
        }
        break;
    }
}
