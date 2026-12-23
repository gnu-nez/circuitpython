// PicoRV32's interrupt extension on the RV32IMC interpreter, with ESP-IDF's own instruction macros (espidf/
// ulp_riscv_interrupt_ops.h): getq/setq, maskirq (the mask's reset value all ones), interrupts taken in a counting loop
// that must still count exactly 1000 (q0 resumes where it left off), q1 naming the interrupt, and a masked interrupt
// left pending.  Results in memory at 0x400 for test_irq.c to check.
#include "ulp_riscv_interrupt_ops.h"
    .section .text.init
    .globl _start
_start:
    j main
    .balign 0x10
irq_vector:
    getq_insn(t0, q1)
    lw t1, 0x400(zero)
    addi t1, t1, 1
    sw t1, 0x400(zero)
    sw t0, 0x404(zero)
    getq_insn(t2, q0)
    sw t2, 0x408(zero)
    retirq_insn()
main:
    li a0, 0x1234
    setq_insn(q2, a0)
    getq_insn(a1, q2)
    sw a1, 0x40c(zero)
    maskirq_insn(a2, zero)
    sw a2, 0x410(zero)
    li s0, 0
loop:
    addi s0, s0, 1
    li s1, 1000
    blt s0, s1, loop
    sw s0, 0x414(zero)
    li a3, 2
    maskirq_insn(a4, a3)
    sw a4, 0x418(zero)
    li s0, 0
loop2:
    addi s0, s0, 1
    li s1, 1000
    blt s0, s1, loop2
    ecall
