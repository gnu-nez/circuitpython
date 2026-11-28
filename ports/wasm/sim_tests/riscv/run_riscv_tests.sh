#!/bin/bash
# The official riscv-tests suites (rv32ui, rv32um, rv32uc) on the simulator's RV32IMC interpreter (port/rv32_core.c),
# natively.  Each rv32ui and rv32um program is assembled twice, without and with the C extension (the assembler then
# compresses what it can, so the compressed instructions run across all of them too); rv32uc with it.
#   sim_tests/riscv/run_riscv_tests.sh RISCV_TESTS_DIR     (from ports/wasm; riscv64-unknown-elf-gcc on the path)
set -u
T=${1:?the riscv-tests checkout}
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT        # (it was left in the temp directory: 2026-11-28)
gcc -O2 -Wall -o "$OUT/rv32_run" "$HERE/rv32_run.c" "$HERE/../../port/rv32_core.c" || exit 2
pass=0; fail=0; failed=""
run() {   # suite test march
    local s=$1 t=$2 m=$3 e="$OUT/$1-$2-$3"
    if ! riscv64-unknown-elf-gcc -march=$m -mabi=ilp32 -static -nostdlib -nostartfiles -T "$HERE/link.ld" \
            -I "$HERE/env" -I "$T/isa/macros/scalar" "$T/isa/$s/$t.S" -o "$e.elf" 2> "$e.err"; then
        fail=$((fail + 1)); failed="$failed|$s/$t ($m): assembly failed"; return
    fi
    riscv64-unknown-elf-objcopy -O binary "$e.elf" "$e.bin"
    local r; r=$("$OUT/rv32_run" "$e.bin")
    if [ "${r%% *}" = PASS ]; then pass=$((pass + 1)); else fail=$((fail + 1)); failed="$failed|$s/$t ($m): $r"; fi
}
for s in rv32ui rv32um; do
    for f in "$T/isa/$s"/*.S; do t=$(basename "$f" .S); run $s $t rv32im_zicsr_zifencei; run $s $t rv32imc_zicsr_zifencei; done
done
for f in "$T/isa/rv32uc"/*.S; do run rv32uc $(basename "$f" .S) rv32imc_zicsr_zifencei; done
echo "riscv-tests on the RV32IMC interpreter: $pass passed, $fail failed"
# PicoRV32's interrupt extension (the ULP-RISC-V's), with ESP-IDF's own instruction macros: test_irq.S and test_irq.c.
if riscv64-unknown-elf-gcc -march=rv32imc_zicsr -mabi=ilp32 -static -nostdlib -nostartfiles -T "$HERE/link.ld" -I "$HERE/espidf" \
        "$HERE/test_irq.S" -o "$OUT/test_irq.elf" && riscv64-unknown-elf-objcopy -O binary "$OUT/test_irq.elf" "$OUT/test_irq.bin" \
        && gcc -O2 -Wall -o "$OUT/test_irq" "$HERE/test_irq.c" "$HERE/../../port/rv32_core.c" \
        && "$OUT/test_irq" "$OUT/test_irq.bin" > "$OUT/irq.out"; then
    echo "the interrupt extension: all passed"
else
    fail=$((fail + 1)); echo "the interrupt extension: FAILED"
fi
sed 's/^/  irq: /' "$OUT/irq.out" 2>/dev/null | grep -v "^  irq: PASS"
[ $fail = 0 ]
