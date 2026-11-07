#!/bin/bash
# usage: sim_tests/run_all.sh build-dir [test-dir]   (run from ports/wasm)
# test-dir defaults to sim_tests; it holds tNN_name.py files (or tNN_name/
# folders laid out like a CIRCUITPY drive, run from their code.py) and expected.txt
# (SIM_EXPECTED names another expectations file).
# Device models: tNN_name.devices.mjs, or devices.mjs for the whole dir.
WASM=$1/circuitpython.wasm
DIR=${2:-sim_tests}
pass=0; fail=0
while IFS='|' read -r name expect; do
  dev=""; [ -f "$DIR/devices.mjs" ] && dev="--devices $DIR/devices.mjs"
  [ -f "$DIR/$name.devices.mjs" ] && dev="--devices $DIR/$name.devices.mjs"
  if [ -d "$DIR/$name" ]; then   # a whole CIRCUITPY folder: run its code.py
    out=$(timeout 60 node sim_tests/run_py.mjs $dev --root "$DIR/$name" "$WASM" /code.py 2>/dev/null)
  else
    out=$(timeout 60 node sim_tests/run_py.mjs $dev "$WASM" "$DIR/$name.py" 2>/dev/null)
  fi
  rc=$?
  got=$(echo "$out" | grep -v '^\[runner\]' | sed '/^$/d' | paste -sd';' -)
  info=$(echo "$out" | grep '^\[runner\]')
  if [ "$got" == "$expect" ] && [ $rc -eq 0 ]; then echo "PASS $name"; pass=$((pass+1));
  else echo "FAIL $name (rc=$rc) $info"; echo "     expected: $expect"; echo "     got:      $got"; fail=$((fail+1)); fi
done < "${SIM_EXPECTED:-$DIR/expected.txt}"
echo "== $pass passed, $fail failed"
[ "$fail" -eq 0 ]
