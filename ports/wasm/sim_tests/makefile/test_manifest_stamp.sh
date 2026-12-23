#!/bin/bash
# The manifests' stamp (Makefile: FROZEN_MANIFEST_HASH): tools/makemanifest.py regenerates frozen_content.c only when a
# frozen file is newer than it, so a module removed from a manifest (or one it includes) stayed frozen in an
# incremental build (a bug in CircuitPython's tools/makemanifest.py, in 10.3.2 and 11.0.1).  The stamp removes a build's frozen content when a manifest's contents change.
# This runs make on a no-op target (the stamp acts while make reads the Makefile: nothing is compiled), with a
# temporary build folder and manifest: an unchanged manifest leaves the frozen content, a changed one removes it.
#   sim_tests/makefile/test_manifest_stamp.sh          (from ports/wasm)
cd "$(dirname "$0")/../.." || exit 1
T=$(mktemp -d); B=$T/build; M=$T/manifest.py; P=$T/probe.mk
trap 'rm -rf "$T"' EXIT
printf 'module("a.py", "/nowhere")\n' > "$M"
printf 'stamp-probe:\n\t@true\n' > "$P"
run() { make -f Makefile -f "$P" VARIANT=browser BOARD=raspberry_pi_pico2_w BUILD="$B" FROZEN_MANIFEST="$M" stamp-probe > /dev/null 2>&1; }
frozen() { mkdir -p "$B/frozen_mpy" && touch "$B/frozen_content.c" "$B/frozen_mpy/a.mpy"; }
present() { [ -e "$B/frozen_content.c" ] && [ -e "$B/frozen_mpy/a.mpy" ]; }
failed=0
check() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; failed=$((failed + 1)); fi; }
run; frozen; run; present; check $? "an unchanged manifest leaves the build's frozen content"
printf 'module("b.py", "/nowhere")\n' >> "$M"; run; present; [ $? -ne 0 ]; check $? "a changed manifest removes it (frozen_content.c and frozen_mpy/), so makemanifest makes it again"
frozen; run; present; check $? "unchanged again: left"
[ -s "$B/frozen_manifest.stamp" ]; check $? "the stamp is written in the build folder"
if [ $failed = 0 ]; then echo "== all passed (0 failed)"; exit 0; else echo "== FAILED ($failed failed)"; exit 1; fi
