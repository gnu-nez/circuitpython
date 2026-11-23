#!/bin/bash
# Rebuilds ulp_blink.ulpbin from ulp_blink.S (the binary is committed, so the tests don't need the toolchain;
# .ulpbin, not .bin: CircuitPython's .gitignore ignores *.bin, which left 425's commit without it).
#   sim_tests/espulp/build_ulp.sh        (riscv64-unknown-elf-gcc on the path)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
riscv64-unknown-elf-gcc -march=rv32imc_zicsr -mabi=ilp32 -static -nostdlib -nostartfiles -T "$HERE/../riscv/link.ld" \
    "$HERE/ulp_blink.S" -o /tmp/ulp_blink.elf
riscv64-unknown-elf-objcopy -O binary /tmp/ulp_blink.elf "$HERE/ulp_blink.ulpbin"
echo "ulp_blink.ulpbin: $(wc -c < "$HERE/ulp_blink.ulpbin") bytes"
