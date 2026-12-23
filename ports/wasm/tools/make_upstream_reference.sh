#!/bin/sh
# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# The reference outputs for sim_tests/upstream/test_synthio_upstream.mjs: CircuitPython's own synthio,
# audiofilter, audiotap and hmac tests (tests/circuitpython) run on CircuitPython's own Unix coverage port, built here in single
# precision (MICROPY_FLOAT_IMPL_FLOAT, as a board computes), gzipped into sim_tests/upstream/reference/.
# (Not the tests' .exp files: CircuitPython's CI doesn't run tests/circuitpython, and its own Unix build
# differs from 11 of them.)  Left out, with their reasons in the test: synthio_biquad (one window's 1.2% follows
# sin/cos's last bit, which maths libraries differ in), audiofilter_distortion_antialias (whole decibels at a
# rounding edge), audiofilter_filter_biquads and audiofilter_filter_stereo_biquads (102,400 lines each: too big).  (Gzipped with no name or time, so a reference whose
# output hasn't changed comes out the same.)
#   tools/make_upstream_reference.sh          (from ports/wasm; gcc and libffi's headers needed)
set -e
TOP=$(cd ../.. && pwd)
UNIX=$TOP/ports/unix
make -C "$UNIX" -j2 VARIANT=coverage BUILD=build-coverage-float submodules >/dev/null
make -C "$UNIX" -j2 VARIANT=coverage BUILD=build-coverage-float \
    CFLAGS_EXTRA="-DMICROPY_FLOAT_IMPL=MICROPY_FLOAT_IMPL_FLOAT -Wno-error=double-promotion -Wno-double-promotion -Wno-error=float-conversion" >/dev/null
OUT=$(pwd)/sim_tests/upstream/reference
mkdir -p "$OUT"
cd "$TOP/tests/circuitpython"
for f in $(ls | grep -E '^(synth|audiofilter|audiotap).*\.py$'); do
    t=${f%.py}
    [ -f "$t.py.exp" ] || continue
    case $t in synthio_biquad|audiofilter_distortion_antialias|audiofilter_filter_biquads|audiofilter_filter_stereo_biquads) continue ;; esac
    MICROPYPATH=../testlib "$UNIX/build-coverage-float/micropython" "$f" | gzip -9n > "$OUT/$t.out.gz"
done
# hmac_test: the Unix coverage build has no hmac (the test prints SKIP there), so its own .exp, which is exact.
gzip -9n < hmac_test.py.exp > "$OUT/hmac_test.out.gz"
echo "$(ls "$OUT" | wc -l) references in $OUT"
