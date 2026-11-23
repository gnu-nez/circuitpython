// Builds sim_tests/espulp/ulp_fsm_blink.ulpbin, an FSM program in ESP-IDF's binary format (its header {magic 'ulp\0',
// text_offset, text_size, data_size, bss_size} and text), with ESP-IDF's own macros and loader (espidf/, vendored): each
// run counts itself at word 0x400 (byte 0x1000, as the RISC-V test's), drives RTC GPIO 2 high on odd runs and low on
// even ones (REG_WR to RTC_GPIO_OUT_W1TS/W1TC, the pin at bit 12), WAKEs the main CPU every third run, and halts.
//   gcc -I espidf -o make_fsm_blink make_fsm_blink.c espidf/ulp_macro.c && ./make_fsm_blink ../espulp/ulp_fsm_blink.ulpbin
#include <stdio.h>
#include <string.h>
#include "sdkconfig.h"
#include "ulp.h"
#include "soc/rtc_io_reg.h"

uint32_t fsm_test_rtc_slow_mem[2048];

int main(int argc, char **argv) {
    const ulp_insn_t program[] = {
        I_MOVI(R3, 0x400),          // r3 = the count's word
        I_LD(R0, R3, 0),            // r0 = mem[r3]
        I_ADDI(R0, R0, 1),          // r0 += 1
        I_ST(R0, R3, 0),            // mem[r3] = r0
        I_ANDI(R1, R0, 1),          // r1 = r0 & 1
        M_BXZ(1),                   // even: to label 1
        I_WR_REG(RTC_GPIO_OUT_W1TS_REG, 12, 12, 1),     // odd: GPIO 2 high
        M_BX(2),
        M_LABEL(1),
        I_WR_REG(RTC_GPIO_OUT_W1TC_REG, 12, 12, 1),     // even: GPIO 2 low
        M_LABEL(2),
        I_WR_REG(RTC_GPIO_ENABLE_W1TS_REG, 12, 12, 1),  // GPIO 2 an output
        I_MOVR(R2, R0),             // r2 = the count: subtract 3 until below 3
        M_LABEL(3),
        I_MOVR(R0, R2),
        M_BL(4, 3),                 // r0 < 3: to label 4
        I_SUBI(R2, R2, 3),
        M_BX(3),
        M_LABEL(4),
        M_BG(5, 0),                 // a remainder (r0 > 0): to label 5 (the S2 has M_BL, M_BG, M_BE)
        I_WAKE(),                   // every third run: wake the main CPU
        M_LABEL(5),
        I_HALT(),
    };
    size_t size = sizeof(program) / sizeof(ulp_insn_t);
    if (ulp_process_macros_and_load(0, program, &size) != ESP_OK) {
        fprintf(stderr, "ulp_process_macros_and_load failed\n");
        return 1;
    }
    struct { uint32_t magic; uint16_t text_offset, text_size, data_size, bss_size; } header = { 0x00706c75, 12, (uint16_t)(size * 4), 0, 0 };
    FILE *f = fopen(argv[1], "wb");
    fwrite(&header, 12, 1, f);
    fwrite(fsm_test_rtc_slow_mem, 4, size, f);
    fclose(f);
    printf("%s: %zu instructions, %zu bytes\n", argv[1], size, 12 + size * 4);
    return 0;
}
