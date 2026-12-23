// ESP-IDF's ULP-FSM hardware tests (components/ulp/test_apps/ulp_fsm/main/test_ulp.c at the commit CircuitPython 10.3.2
// pinned, 2b900d12, the same in 11.0.1's cb733171), run natively on the simulator's FSM interpreter (port/ulp_fsm_core.c): the same programs, built with
// ESP-IDF's own I_ and M_ macros (espidf/ulp.h, vendored unchanged) and loaded by ESP-IDF's own
// ulp_process_macros_and_load (espidf/ulp_macro.c, vendored unchanged: it resolves the labels and branches), the same
// memory set-up and the same assertions Espressif makes on chips.  The RTC registers are a plain register file here.
// Plus: I_WAKE signals the main CPU.
#include <stdio.h>
#include <string.h>
#include "sdkconfig.h"
#include "ulp.h"
#include "soc/rtc_cntl_reg.h"
#include "../../port/ulp_fsm_core.h"

uint32_t fsm_test_rtc_slow_mem[2048];
static uint32_t regs[1024];             // word addresses from DR_REG_RTCCNTL_BASE: RTC_CNTL, RTC_IO, SENS, RTC I2C
static int failed = 0;

#define REG_WORD(addr) (((uint32_t)(addr) - DR_REG_RTCCNTL_BASE) / 4)
static uint32_t REG_READ_(uint32_t addr) { return regs[REG_WORD(addr)]; }
static void REG_WRITE_(uint32_t addr, uint32_t v) { regs[REG_WORD(addr)] = v; }

static bool load(void *c, uint32_t w, uint32_t *v) { (void)c; if (w >= 2048) { return false; } *v = fsm_test_rtc_slow_mem[w]; return true; }
static bool store(void *c, uint32_t w, uint32_t v) { (void)c; if (w >= 2048) { return false; } fsm_test_rtc_slow_mem[w] = v; return true; }
static uint32_t rreg(void *c, uint32_t w) { (void)c; return regs[w & 1023]; }
static void wreg(void *c, uint32_t w, uint32_t v) { (void)c; regs[w & 1023] = v; }
static int woke = 0;
static void wake(void *c) { (void)c; woke++; }

// ulp_run(0), and the time ESP-IDF's tests wait: run to HALT.
static int run(void) {
    ulp_fsm_t f = { .load = load, .store = store, .reg_read = rreg, .reg_write = wreg, .wake = wake };
    ulp_fsm_reset(&f, 0);
    int r = ulp_fsm_run(&f, 1000000);
    return r;
}

#define CHECK(cond, what) do { bool ok_ = (cond); printf("%s %s\n", ok_ ? "PASS" : "FAIL", what); failed += !ok_; } while (0)

static void addition_test(void) {
    memset(fsm_test_rtc_slow_mem, 0, CONFIG_ULP_COPROC_RESERVE_MEM);
    const ulp_insn_t program[] = {
        I_MOVI(R3, 16),     // r3 = 16
        I_LD(R0, R3, 0),    // r0 = mem[r3 + 0]
        I_LD(R1, R3, 1),    // r1 = mem[r3 + 1]
        I_ADDR(R2, R0, R1), // r2 = r0 + r1
        I_ST(R2, R3, 2),    // mem[r3 + 2] = r2
        I_HALT()            // halt
    };
    RTC_SLOW_MEM[16] = 10;
    RTC_SLOW_MEM[17] = 11;
    size_t size = sizeof(program) / sizeof(ulp_insn_t);
    bool loaded = ulp_process_macros_and_load(0, program, &size) == ESP_OK;
    int r = run();
    CHECK(loaded && r == FSM_HALT && (RTC_SLOW_MEM[18] & 0xffff) == 10 + 11, "ULP FSM addition test (mem[18] = 10 + 11)");
}

static void subtraction_and_branch_test(void) {
    memset(fsm_test_rtc_slow_mem, 0, CONFIG_ULP_COPROC_RESERVE_MEM);
    const ulp_insn_t program[] = {
        I_MOVI(R0, 34),     // r0 = 34
        M_LABEL(1),         // define a label with label number as 1
        I_MOVI(R1, 32),     // r1 = 32
        I_LD(R1, R1, 0),    // r1 = mem[32 + 0]
        I_MOVI(R2, 33),     // r2 = 33
        I_LD(R2, R2, 0),    // r2 = mem[33 + 0]
        I_SUBR(R3, R1, R2), // r3 = r1 - r2
        I_ST(R3, R0, 0),    // mem[r0 + 0] = r3
        I_ADDI(R0, R0, 1),  // r0 = r0 + 1
        M_BL(1, 64),        // branch to label 1 if r0 < 64
        I_HALT(),           // halt
    };
    RTC_SLOW_MEM[32] = 42;
    RTC_SLOW_MEM[33] = 18;
    size_t size = sizeof(program) / sizeof(ulp_insn_t);
    bool loaded = ulp_process_macros_and_load(0, program, &size) == ESP_OK;
    int r = run();
    bool all = true;
    for (int i = 34; i < 64; ++i) {
        all = all && (RTC_SLOW_MEM[i] & 0xffff) == 42 - 18;
    }
    CHECK(loaded && r == FSM_HALT && all && RTC_SLOW_MEM[64] == 0, "ULP FSM subtraction and branch test (mem[34..63] = 42 - 18, mem[64] = 0)");
}

static void peripheral_registers_test(void) {
    memset(fsm_test_rtc_slow_mem, 0, CONFIG_ULP_COPROC_RESERVE_MEM);
    const ulp_insn_t program[] = {
        I_MOVI(R1, 64),                                 // r1 = 64
        I_RD_REG(RTC_CNTL_STORE1_REG, 0, 15),           // r0 = REG_READ(RTC_CNTL_STORE1_REG[15:0])
        I_ST(R0, R1, 0),                                // mem[r1 + 0] = r0
        I_RD_REG(RTC_CNTL_STORE1_REG, 4, 11),           // r0 = REG_READ(RTC_CNTL_STORE1_REG[11:4])
        I_ST(R0, R1, 1),                                // mem[r1 + 1] = r0
        I_RD_REG(RTC_CNTL_STORE1_REG, 16, 31),          // r0 = REG_READ(RTC_CNTL_STORE1_REG[31:16])
        I_ST(R0, R1, 2),                                // mem[r1 + 2] = r0
        I_RD_REG(RTC_CNTL_STORE1_REG, 20, 27),          // r0 = REG_READ(RTC_CNTL_STORE1_REG[27:20])
        I_ST(R0, R1, 3),                                // mem[r1 + 3] = r0
        I_WR_REG(RTC_CNTL_STORE0_REG, 0, 7, 0x89),      // REG_WRITE(RTC_CNTL_STORE0_REG[7:0], 0x89)
        I_WR_REG(RTC_CNTL_STORE0_REG, 8, 15, 0xab),     // REG_WRITE(RTC_CNTL_STORE0_REG[15:8], 0xab)
        I_WR_REG(RTC_CNTL_STORE0_REG, 16, 23, 0xcd),    // REG_WRITE(RTC_CNTL_STORE0_REG[23:16], 0xcd)
        I_WR_REG(RTC_CNTL_STORE0_REG, 24, 31, 0xef),    // REG_WRITE(RTC_CNTL_STORE0_REG[31:24], 0xef)
        I_LD(R0, R1, 4),                                // r0 = mem[r1 + 4]
        I_ADDI(R0, R0, 1),                              // r0 = r0 + 1
        I_ST(R0, R1, 4),                                // mem[r1 + 4] = r0
        I_END(),                                        // stop ULP timer
        I_HALT()                                        // halt
    };
    REG_WRITE_(RTC_CNTL_STORE1_REG, 0x89abcdef);
    size_t size = sizeof(program) / sizeof(ulp_insn_t);
    bool loaded = ulp_process_macros_and_load(0, program, &size) == ESP_OK;
    int r = run();
    CHECK(loaded && r == FSM_HALT, "ULP FSM can write and read peripheral registers: the program runs to HALT");
    CHECK(REG_READ_(RTC_CNTL_STORE0_REG) == 0xefcdab89, "REG_WR: STORE0 built a byte at a time = 0xefcdab89");
    CHECK((RTC_SLOW_MEM[64] & 0xffff) == 0xcdef && (RTC_SLOW_MEM[65] & 0xffff) == 0xde && (RTC_SLOW_MEM[66] & 0xffff) == 0x89ab
        && (RTC_SLOW_MEM[67] & 0xffff) == 0x9a, "REG_RD: STORE1 [15:0] 0xcdef, [11:4] 0xde, [31:16] 0x89ab, [27:20] 0x9a");
    CHECK((RTC_SLOW_MEM[68] & 0xffff) == 1, "LD, ADDI, ST: mem[68] = 1");
}

static void wake_test(void) {
    memset(fsm_test_rtc_slow_mem, 0, CONFIG_ULP_COPROC_RESERVE_MEM);
    const ulp_insn_t program[] = { I_MOVI(R0, 1), I_WAKE(), I_HALT() };
    size_t size = sizeof(program) / sizeof(ulp_insn_t);
    woke = 0;
    bool loaded = ulp_process_macros_and_load(0, program, &size) == ESP_OK;
    int r = run();
    CHECK(loaded && r == FSM_HALT && woke == 1, "I_WAKE signals the main CPU once");
}

int main(void) {
    addition_test();
    subtraction_and_branch_test();
    peripheral_registers_test();
    wake_test();
    printf(failed ? "== FAILED (%d failed)\n" : "== all passed (0 failed)\n", failed);
    return failed ? 1 : 0;
}
