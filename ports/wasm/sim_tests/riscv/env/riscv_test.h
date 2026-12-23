// The test environment riscv-tests asks each core under test to give it (as cores such as PicoRV32 give their own):
// the program at address 0 in machine mode with no traps; a pass ends in an ecall with gp (TESTNUM) = 1, a failure in an
// ecall with gp = (the failing test's number << 1) | 1, which sim_tests/riscv/rv32_run.c reports.
#ifndef RV32_TEST_ENV_H
#define RV32_TEST_ENV_H
#define TESTNUM gp
#define RVTEST_RV32U .macro init; .endm
#define RVTEST_RV64U RVTEST_RV32U
#define RVTEST_RV32M RVTEST_RV32U
#define RVTEST_RV64M RVTEST_RV32U
#define RVTEST_CODE_BEGIN .section .text.init; .align 4; .globl _start; _start: init;
#define RVTEST_CODE_END unimp
#define RVTEST_PASS li gp, 1; ecall
#define RVTEST_FAIL sll gp, gp, 1; or gp, gp, 1; ecall
#define EXTRA_DATA
#define RVTEST_DATA_BEGIN EXTRA_DATA .align 4; .global begin_signature; begin_signature:
#define RVTEST_DATA_END .align 4; .global end_signature; end_signature:
#endif
