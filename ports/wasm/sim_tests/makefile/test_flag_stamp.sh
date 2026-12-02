#!/bin/bash
# The settings stamp covers the flags given object by object (Makefile: BOARD_FLOAT_FLAGS, the single-precision
# constants), not only CFLAGS: a build made with other per-object flags is cleaned, so every object is made again.  (It
# covered CFLAGS only, so the single-precision constants' flag left a build's old objects in place: 456, found 2026-11-28 by reasoning before a
# verification would have packaged them; this test is so the next one is found by a test.)  As test_manifest_stamp.sh:
# make on a no-op target (the stamp acts while make reads the Makefile: nothing is compiled), a temporary build folder.
#   sim_tests/makefile/test_flag_stamp.sh          (from ports/wasm)
cd "$(dirname "$0")/../.." || exit 1
T=$(mktemp -d); B=$T/build; P=$T/probe.mk
trap 'rm -rf "$T"' EXIT
printf 'stamp-probe:\n\t@true\n' > "$P"
run() { make -f Makefile -f "$P" VARIANT=browser BOARD=raspberry_pi_pico2_w BUILD="$B" "$@" stamp-probe > /dev/null 2>&1; }
# (A header with content: an empty one is removed anyway, by the check for interrupted builds, 446.)
made() { mkdir -p "$B/genhdr" && echo "#define X 1" > "$B/genhdr/qstrdefs.generated.h"; }
present() { [ -e "$B/genhdr/qstrdefs.generated.h" ]; }
failed=0
check() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; failed=$((failed + 1)); fi; }
run; made; run; present; check $? "the same per-object flags: the build's generated files kept"
run BOARD_FLOAT_FLAGS=-DCHANGED_FOR_THE_TEST; present; [ $? -ne 0 ]; check $? "other per-object flags: the build cleaned (every object made again)"
grep -q '^\$(filter-out \$(PORT_OWN_OBJ),\$(OBJ)): CFLAGS += \$(BOARD_FLOAT_FLAGS)$' Makefile; check $? "the per-object rule gives the variable the stamp covers (not the flag written out)"
# picolibc's maths objects (the MagTag) depend on no generated header, so the stamp's cleaning doesn't reach them:
# their rule depends on the stamp file instead (without it sf_sin.o kept the old flags' code, 2026-11-29).
grep -q '^\$(BUILD)/\$(PICOLIBC_DIR)/%.o: \$(PICOLIBC_DIR)/%.c \$(CONFIG_STAMP)$' Makefile; check $? "picolibc's objects depend on the settings stamp (they depend on no generated header)"
# Protomatter's core.o flags (rgbmatrix's boards) likewise: named, in the stamp's text, core.o on the stamp file.
grep -q '^CONFIG_TEXT += | protomatter: \$(PROTOMATTER_CFLAGS)$' Makefile && grep -q '^\$(BUILD)/lib/protomatter/src/core.o: \$(CONFIG_STAMP)$' Makefile; check $? "Protomatter's core.o flags in the stamp, and core.o depending on the stamp file"
if [ $failed = 0 ]; then echo "== all passed (0 failed)"; exit 0; else echo "== FAILED ($failed failed)"; exit 1; fi
