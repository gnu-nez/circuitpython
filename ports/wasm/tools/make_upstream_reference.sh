#!/bin/sh
# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# The reference outputs for sim_tests/upstream/test_synthio_upstream.mjs: CircuitPython's own synthio and
# audiofilter tests (tests/circuitpython) run on CircuitPython's own Unix coverage port, built here in single
# precision (MICROPY_FLOAT_IMPL_FLOAT, as a board computes), gzipped into sim_tests/upstream/reference/.
# (Not the tests' .exp files: CircuitPython's CI doesn't run tests/circuitpython, and its own Unix build
# differs from 11 of them.)  Left out, with their reasons in the test: audiofilter_filter_biquads and
# audiofilter_filter_stereo_biquads (they pass a list where 10.3.2's code wants a tuple, and fail the same
# way on the Unix build), synthio_biquad (one window's 1.2% follows sin/cos's last bit, which maths
# libraries differ in).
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
for f in $(ls | grep -E '^(synth|audiofilter).*\.py$'); do
    t=${f%.py}
    [ -f "$t.py.exp" ] || continue
    case $t in audiofilter_filter_biquads|audiofilter_filter_stereo_biquads|synthio_biquad) continue ;; esac
    MICROPYPATH=../testlib "$UNIX/build-coverage-float/micropython" "$f" | gzip -9 > "$OUT/$t.out.gz"
done
echo "$(ls "$OUT" | wc -l) references in $OUT"
