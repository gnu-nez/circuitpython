#!/bin/bash
# usage: sim_tests/run_all.sh build-dir [test-dir]   (run from ports/wasm)
# test-dir defaults to sim_tests; it holds tNN_name.py files (or tNN_name/
# folders laid out like a CIRCUITPY drive, run from their code.py) and expected.txt
# (SIM_EXPECTED names another expectations file).
# Device models: tNN_name.devices.mjs, or devices.mjs for the whole dir.
WASM=$1/circuitpython.wasm
DIR=${2:-sim_tests}
pass=0; fail=0
# A test past its time: SIGUSR2 first, for node's diagnostic report (its JS and native stacks, its live handles), then
# SIGKILL 5 s later.  (A program that finished and a process that didn't exit was Node 26's process.exit() at times
# never returning, as in review finding R54: run_py.mjs now lets the process end by itself.)
REPORTS=${SIM_REPORTS:-${TMPDIR:-/tmp}}
LIMIT=${SIM_TIMEOUT:-60}
NODE_REPORT="--report-on-signal --report-signal=SIGUSR2 --report-directory=$REPORTS"
while IFS='|' read -r name expect; do
  dev=""; [ -f "$DIR/devices.mjs" ] && dev="--devices $DIR/devices.mjs"
  [ -f "$DIR/$name.devices.mjs" ] && dev="--devices $DIR/$name.devices.mjs"
  # A suite's stage.txt: more folders (one per line, from the port's folder) a FAT build's drive
  # needs, such as a library another suite keeps (the runner puts the program's own folder there).
  [ -f "$DIR/stage.txt" ] && while read -r extra; do [ -n "$extra" ] && dev="$dev --stage $extra"; done < "$DIR/stage.txt"
  if [ -d "$DIR/$name" ]; then   # a whole CIRCUITPY folder: run its code.py
    out=$(timeout -s USR2 -k 5 "$LIMIT" node $NODE_REPORT sim_tests/run_py.mjs $dev --root "$DIR/$name" "$WASM" /code.py 2>/dev/null)
  else
    out=$(timeout -s USR2 -k 5 "$LIMIT" node $NODE_REPORT sim_tests/run_py.mjs $dev "$WASM" "$DIR/$name.py" 2>/dev/null)
  fi
  rc=$?
  got=$(echo "$out" | grep -v '^\[runner\]' | sed '/^$/d' | paste -sd';' -)
  info=$(echo "$out" | grep '^\[runner\]')
  if [ "$got" == "$expect" ] && [ $rc -eq 0 ]; then echo "PASS $name"; pass=$((pass+1))
    case "$info" in *"didn't end by itself"*) echo "     (the process didn't end by itself: something the run left open; exited 5 s later)";; esac
  else echo "FAIL $name (rc=$rc) $info"; echo "     expected: $expect"; echo "     got:      $got"; fail=$((fail+1))
    if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then
      r=$(ls -t "$REPORTS"/report.*.json 2>/dev/null | head -1)
      case "$info" in *finished=true*) w="finished but didn't exit";; *) w="past its ${LIMIT} s";; esac
      echo "     ($w: node's diagnostic report ${r:-not written})"
    fi
  fi
done < "${SIM_EXPECTED:-$DIR/expected.txt}"
echo "== $pass passed, $fail failed"
[ "$fail" -eq 0 ]
