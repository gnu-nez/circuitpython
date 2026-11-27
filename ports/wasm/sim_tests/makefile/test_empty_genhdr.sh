#!/bin/bash
# An empty generated header (an interrupted build: a process killed while it was written, which make's
# .DELETE_ON_ERROR can't cover) is removed when make reads the Makefile, so it's made again (Makefile: EMPTY_GENHDR).
# Parse-only: make on a no-op target with a temporary build folder; nothing is compiled.
#   sim_tests/makefile/test_empty_genhdr.sh          (from ports/wasm)
cd "$(dirname "$0")/../.." || exit 1
T=$(mktemp -d); B=$T/build; P=$T/probe.mk
trap 'rm -rf "$T"' EXIT
printf 'genhdr-probe:\n\t@true\n' > "$P"
run() { make -f Makefile -f "$P" VARIANT=browser BOARD=raspberry_pi_pico2_w BUILD="$B" genhdr-probe 2>&1; }
run > /dev/null      # (a new build folder: the settings and manifest stamps are written first, which clean genhdr)
mkdir -p "$B/genhdr"; : > "$B/genhdr/empty.h"; echo '#define X 1' > "$B/genhdr/full.h"; : > "$B/genhdr/qstr.split"
out=$(run)
failed=0
check() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; failed=$((failed + 1)); fi; }
[ ! -e "$B/genhdr/empty.h" ]; check $? "an empty generated header is removed (made again by its rule)"
[ -s "$B/genhdr/full.h" ]; check $? "a header with content is kept"
[ -e "$B/genhdr/qstr.split" ]; check $? "an empty file that isn't a header (a stamp) is left alone"
echo "$out" | grep -q "Removing empty generated headers (an interrupted build): empty.h"; check $? "make says which it removed"
if [ $failed = 0 ]; then echo "== all passed (0 failed)"; exit 0; else echo "== FAILED ($failed failed)"; exit 1; fi
