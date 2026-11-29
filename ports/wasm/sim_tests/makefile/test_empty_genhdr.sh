#!/bin/bash
# An empty generated header or collected list (an interrupted build: a process killed while it was written, which
# make's .DELETE_ON_ERROR can't cover) makes genhdr untrustworthy, so make removes it when it reads the Makefile and the
# build makes it again (Makefile: EMPTY_GENHDR).
# Parse-only: make on a no-op target with a temporary build folder; nothing is compiled.
#   sim_tests/makefile/test_empty_genhdr.sh          (from ports/wasm)
cd "$(dirname "$0")/../.." || exit 1
T=$(mktemp -d); B=$T/build; P=$T/probe.mk
trap 'rm -rf "$T"' EXIT
printf 'genhdr-probe:\n\t@true\n' > "$P"
run() { make -f Makefile -f "$P" VARIANT=browser BOARD=raspberry_pi_pico2_w BUILD="$B" genhdr-probe 2>&1; }
run > /dev/null      # (a new build folder: the settings and manifest stamps are written first, which clean genhdr)
failed=0
check() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; failed=$((failed + 1)); fi; }
plant() { rm -rf "$B/genhdr"; mkdir -p "$B/genhdr"; echo '#define X 1' > "$B/genhdr/full.h"; echo 'Q(x)' > "$B/genhdr/qstrdefs.collected"; : > "$B/genhdr/qstr.split"; : > "$B/genhdr/qstr.i.last"; mkdir -p "$B/genhdr/module"; echo x > "$B/genhdr/module/a.c.module"; }
plant; : > "$B/genhdr/moduledefs.h"; out=$(run)
[ ! -e "$B/genhdr" ]; check $? "an empty header: genhdr removed, to be made again from the sources"
echo "$out" | grep -q "Removing $B/genhdr: an interrupted build left empty moduledefs.h"; check $? "make says which file was empty"
plant; : > "$B/genhdr/moduledefs.collected"; run > /dev/null
[ ! -e "$B/genhdr" ]; check $? "an empty collected list (moduledefs.collected, as 445's verification met): genhdr removed"
plant; rm -f "$B/genhdr/module/a.c.module"; run > /dev/null
[ ! -e "$B/genhdr" ]; check $? "an empty split folder (module/, made before it's filled: the verification at 460 after a restart): genhdr removed"
plant; run > /dev/null
[ -s "$B/genhdr/full.h" ] && [ -e "$B/genhdr/qstr.split" ] && [ -e "$B/genhdr/qstr.i.last" ]; check $? "only the stamps empty (by design), the split folder filled: nothing removed"
if [ $failed = 0 ]; then echo "== all passed (0 failed)"; exit 0; else echo "== FAILED ($failed failed)"; exit 1; fi
