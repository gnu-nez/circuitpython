// Runs test_irq.S (assembled with ESP-IDF's macros) on the RV32IMC interpreter with interrupts raised at set points:
// interrupt 0 at instruction 100 and interrupt 2 at 500 (both in the first loop, unmasked), interrupt 1 at 3500 (in the
// second loop, after maskirq masked it).  Checks what the program recorded and what's still pending.
#include <stdio.h>
#include <string.h>
#include "../../port/rv32_core.h"

static uint8_t mem[65536];
static bool load(void *x, uint32_t a, int n, uint32_t *v) { (void)x; if (a + n > sizeof(mem)) { return false; } *v = 0; for (int i = 0; i < n; i++) { *v |= (uint32_t)mem[a + i] << (8 * i); } return true; }
static bool store(void *x, uint32_t a, int n, uint32_t v) { (void)x; if (a + n > sizeof(mem)) { return false; } for (int i = 0; i < n; i++) { mem[a + i] = (uint8_t)(v >> (8 * i)); } return true; }
static uint32_t word(uint32_t a) { uint32_t v; load(NULL, a, 4, &v); return v; }

int main(int argc, char **argv) {
    FILE *f = fopen(argv[1], "rb");
    if (!f || argc < 2) { return 2; }
    size_t n = fread(mem, 1, sizeof(mem), f); fclose(f); (void)n;
    rv32_t c = { .load = load, .store = store };
    rv32_reset(&c, 0);
    c.irq_vector = 0x10;
    int r = RV32_OK, failed = 0;
    while (r == RV32_OK && c.cycles < 100000) {
        if (c.cycles == 100) { c.irq_pending |= 1; }
        if (c.cycles == 500) { c.irq_pending |= 4; }
        if (c.cycles == 3500) { c.irq_pending |= 2; }
        r = rv32_step(&c);
    }
#define CHECK(cond, what) do { bool ok = (cond); printf("%s %s\n", ok ? "PASS" : "FAIL", what); failed += !ok; } while (0)
    CHECK(r == RV32_ECALL, "the program runs to its end");
    CHECK(word(0x40c) == 0x1234, "setq then getq: a q register keeps a value");
    CHECK(word(0x410) == 0xffffffffu, "maskirq returns the old mask: all masked at reset");
    CHECK(word(0x400) == 2 && word(0x404) == 4, "two interrupts taken, the last with q1 = its bit (4)");
    CHECK(word(0x414) == 1000, "the interrupted loop still counts exactly 1000 (q0 resumes where it left off)");
    CHECK(word(0x408) >= 0x10 && word(0x408) < 0x100, "q0 held an address in the program");
    CHECK(word(0x418) == 0, "maskirq again: the mask the program set (0)");
    CHECK(c.irq_pending == 2 && !c.irq_active, "the masked interrupt stays pending, not taken");
    printf(failed ? "== FAILED (%d failed)\n" : "== all passed (0 failed)\n", failed);
    return failed ? 1 : 0;
}
