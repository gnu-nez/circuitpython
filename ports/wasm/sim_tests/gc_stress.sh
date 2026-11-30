#!/bin/bash
# The GC stress build (FUTURE-WORK: a garbage-collection stress build): a test build, not for fidelity.  A collection
# after every GC_STRESS_BYTES allocated (256 by default), anywhere (SPILL_POINTERS=1: the usual build only asks, and
# collects at the next safe point), to find C code holding a pointer the collector doesn't see: a crash or a corrupted
# object.  Builds a board's stress variant in its own folder (build-gcstress-<board>, or build-gcstress for the generic
# standard build) and runs its suite on it.
#   sim_tests/gc_stress.sh [board] [bytes]        (from ports/wasm; WASI_SDK as for any build, and WASM_OPT, binaryen's wasm-opt,
#                                                  for the spill step)
# Expected differences, not bugs: t46_heap_limit_note waits for the note the usual build prints when its deferred
# collection lets the heap reach its limit, which a build collecting this often never reaches (it runs out of time).
# Results 2026-11-30 at 256 bytes: the generic suite 51 of 52 (t46, as above), the CPX's 14 of 14, the Pico 2 W's 6 of 6.
set -u
cd "$(dirname "$0")/.." || exit 1
board=${1:-}; bytes=${2:-256}
: "${WASM_OPT:=$(command -v wasm-opt 2>/dev/null)}"
[ -n "$WASM_OPT" ] || { echo "WASM_OPT: binaryen's wasm-opt is needed (--spill-pointers)" >&2; exit 2; }
if [ -z "$board" ]; then
    build=build-gcstress; args=(VARIANT=standard); suite=()
else
    build=build-gcstress-$board
    # (The board's variant as its usual build has it, as the sweep finds it: the CPX's standard, the others' browser.)
    if [ -d "build-$board-standard" ]; then v=standard; elif [ -d "build-$board-browser" ]; then v=browser; else echo "no usual build of $board to take its variant from" >&2; exit 2; fi
    args=(VARIANT=$v BOARD=$board); suite=(sim_tests/boards/$board/)
fi
echo "building $build (GC_STRESS_BYTES=$bytes)"
make "${args[@]}" BUILD="$build" GC_STRESS=1 GC_STRESS_BYTES="$bytes" WASM_OPT="$WASM_OPT" -j2 > "/tmp/gc_stress_$$.log" 2>&1 \
    || { tail -5 "/tmp/gc_stress_$$.log"; rm -f "/tmp/gc_stress_$$.log"; echo "== the build failed"; exit 1; }
rm -f "/tmp/gc_stress_$$.log"
bash sim_tests/run_all.sh "$build" "${suite[@]}"
