#!/bin/bash
# usage: sim_tests/run_all.sh build-dir [test-dir]   (run from ports/wasm)
# test-dir defaults to sim_tests; it holds tNN_name.py files and expected.txt.
# Device models: tNN_name.devices.mjs, or devices.mjs for the whole dir.
WASM=$1/circuitpython.wasm
DIR=${2:-sim_tests}
pass=0; fail=0
while IFS='|' read -r name expect; do
  dev=""; [ -f "$DIR/devices.mjs" ] && dev="--devices $DIR/devices.mjs"
  [ -f "$DIR/$name.devices.mjs" ] && dev="--devices $DIR/$name.devices.mjs"
  out=$(timeout 60 node sim_tests/run_py.mjs $dev "$WASM" "$DIR/$name.py" 2>/dev/null)
  rc=$?
  got=$(echo "$out" | grep -v '^\[runner\]' | sed '/^$/d' | paste -sd';' -)
  info=$(echo "$out" | grep '^\[runner\]')
  if [ "$got" == "$expect" ] && [ $rc -eq 0 ]; then echo "PASS $name"; pass=$((pass+1));
  else echo "FAIL $name (rc=$rc) $info"; echo "     expected: $expect"; echo "     got:      $got"; fail=$((fail+1)); fi
done < "$DIR/expected.txt"
echo "== $pass passed, $fail failed"
[ "$fail" -eq 0 ]
