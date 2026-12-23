/* A riscv-tests program at address 0 (sim_tests/riscv/rv32_run.c loads it there). */
ENTRY(_start)
SECTIONS {
  . = 0x0;
  .text.init : { *(.text.init) }
  .text : { *(.text) }
  .data : { *(.data) *(.data.*) *(.sdata) *(.sdata.*) }
  .bss : { *(.bss) *(.sbss) }
}
