// Runs one riscv-tests program (a flat binary loaded at 0) on the simulator's RV32IMC interpreter (port/rv32_core.c),
// natively: prints PASS, or FAIL and the failing test's number, or why the core stopped.  64 KB of memory; loads and
// stores of any alignment (the interpreter's embedder decides; here a plain RAM).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../../port/rv32_core.h"

static uint8_t mem[65536];

static bool load(void *ctx, uint32_t addr, int size, uint32_t *value) {
    (void)ctx;
    if (addr + (uint32_t)size > sizeof(mem) || addr + (uint32_t)size < addr) {
        return false;
    }
    uint32_t v = 0;
    for (int i = 0; i < size; i++) {
        v |= (uint32_t)mem[addr + i] << (8 * i);
    }
    *value = v;
    return true;
}

static bool store(void *ctx, uint32_t addr, int size, uint32_t value) {
    (void)ctx;
    if (addr + (uint32_t)size > sizeof(mem) || addr + (uint32_t)size < addr) {
        return false;
    }
    for (int i = 0; i < size; i++) {
        mem[addr + i] = (uint8_t)(value >> (8 * i));
    }
    return true;
}

int main(int argc, char **argv) {
    FILE *f = argc > 1 ? fopen(argv[1], "rb") : NULL;
    if (!f) {
        fprintf(stderr, "usage: rv32_run program.bin\n");
        return 2;
    }
    size_t n = fread(mem, 1, sizeof(mem), f);
    fclose(f);
    (void)n;
    rv32_t c = { .load = load, .store = store };
    rv32_reset(&c, 0);
    int r = rv32_run(&c, 10000000);
    static const char *why[] = { "ran out of steps", "ecall", "ebreak", "illegal instruction", "load fault", "store fault", "misaligned jump", "halted" };
    if (r == RV32_ECALL && c.x[3] == 1) {
        printf("PASS (%llu instructions)\n", (unsigned long long)c.cycles);
        return 0;
    }
    if (r == RV32_ECALL) {
        printf("FAIL test %u\n", c.x[3] >> 1);
        return 1;
    }
    printf("STOPPED: %s at pc 0x%x (0x%08x)\n", why[r], c.pc, c.stop_info);
    return 1;
}
