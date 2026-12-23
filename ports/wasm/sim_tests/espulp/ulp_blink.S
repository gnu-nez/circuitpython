// A ULP-RISC-V program for the ESP32-S2, with the register addresses ESP-IDF's own ULP code uses (its RISCV_REG_CONV
// of the S2's RTC registers): each run counts itself in RTC slow memory at 0x1000, drives RTC GPIO 2 high on odd runs
// and low on even ones (ENABLE_W1TS 0xA410, OUT_W1TS 0xA404, OUT_W1TC 0xA408; the pins from bit 10), wakes the main
// CPU every third run (RTC_CNTL_SW_CPU_INT, bit 0 of 0x8018), and halts (COCPU_DONE | COCPU_SHUT_RESET_EN in 0x8100),
// so the ULP timer starts it again after its period.  Built by build_ulp.sh into ulp_blink.ulpbin.
    .section .text.init
    .globl _start
_start:
    j main
    .balign 0x10
irq:
    j irq
main:
    li t0, 0x1000
    lw t1, 0(t0)
    addi t1, t1, 1
    sw t1, 0(t0)
    li t2, 0xA410
    li t3, 1 << 12
    sw t3, 0(t2)
    andi t4, t1, 1
    beqz t4, 1f
    li t2, 0xA404
    sw t3, 0(t2)
    j 2f
1:  li t2, 0xA408
    sw t3, 0(t2)
2:  li t5, 3
    remu t6, t1, t5
    bnez t6, 3f
    li t2, 0x8018
    li t3, 1
    sw t3, 0(t2)
3:  li t2, 0x8100
    li t3, (1 << 25) | (1 << 22)
    sw t3, 0(t2)
4:  j 4b
