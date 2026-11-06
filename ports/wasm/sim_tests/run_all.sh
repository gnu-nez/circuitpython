#!/bin/bash
# usage: sim_tests/run_all.sh build-dir   (run from ports/wasm)
WASM=$1/circuitpython.wasm
pass=0; fail=0
while IFS='|' read -r name expect; do
  dev=""; [ -f "sim_tests/$name.devices.mjs" ] && dev="--devices sim_tests/$name.devices.mjs"
  out=$(timeout 30 node sim_tests/run_py.mjs $dev "$WASM" "sim_tests/$name.py" 2>/dev/null)
  rc=$?
  got=$(echo "$out" | grep -v '^\[runner\]' | sed '/^$/d' | paste -sd';' -)
  info=$(echo "$out" | grep '^\[runner\]')
  if [ "$got" == "$expect" ] && [ $rc -eq 0 ]; then echo "PASS $name"; pass=$((pass+1));
  else echo "FAIL $name (rc=$rc) $info"; echo "     expected: $expect"; echo "     got:      $got"; fail=$((fail+1)); fi
done < sim_tests/expected.txt
echo "== $pass passed, $fail failed"
[ "$fail" -eq 0 ]
