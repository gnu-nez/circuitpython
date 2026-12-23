#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Every simulator target built in this checkout, and with TESTS=1 every test run: the README's "every target, and
# every test" in one command, built as CI builds them (.github/workflows/wasm-port.yml).  From ports/wasm:
#   tools/build_all.sh                    every target (tools/targets.sh)
#   tools/build_all.sh magtag cpx         those targets
#   TESTS=1 tools/build_all.sh            then tools/run_tests.sh, with its settings (ELECTRON_DIR, MCP_TEST, ...)
#   WASI_SDK=/path/to/wasi-sdk-34.0 WASM_OPT=/path/to/wasm-opt tools/build_all.sh     your own tools
#
# Without WASI_SDK and WASM_OPT, wasi-sdk 34 and binaryen 133 are downloaded into build-tools/ (Linux and macOS,
# x86_64 and arm64).  CircuitPython's generators' Python packages (tools/requirements-build.txt) go into a venv in
# build-tools/venv (VENV=0: the python3 on PATH has them).  Each build's output: build-tools/logs/build-<target>.log.
# A rerun resumes: make rebuilds only what changed.  A build cut short while it wrote its generated headers fails
# in them the next time: such a build is made again once, with its genhdr removed.
# JOBS: make's -j (default: the number of CPUs).  tools/check_tools.sh checks the machine first.
#
# Needs: git, curl, tar, make, a C compiler (for mpy-cross), python3 with venv; node >= 22 for the tests.
set -euo pipefail
cd "$(dirname "$0")/.."
JOBS=${JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 2)}
TESTS=${TESTS:-0}
T=build-tools
mkdir -p "$T/logs"
log() { printf '\n== %s\n' "$*"; }

TARGETS=${*:-$(tools/targets.sh)}
for t in $TARGETS; do tools/targets.sh args "$t" >/dev/null || { echo "unknown target: $t (tools/targets.sh lists them)" >&2; exit 2; }; done

log "tools: wasi-sdk 34, binaryen 133"
if [ -z "${WASI_SDK:-}" ] || [ -z "${WASM_OPT:-}" ]; then
  # The two projects name ARM64 Linux differently (wasi-sdk arm64-linux, binaryen aarch64-linux).
  case "$(uname -s)" in Linux) os=linux ;; Darwin) os=macos ;; *) os= ;; esac
  case "$(uname -m)" in
    x86_64|amd64) WP="x86_64-$os"; BP="x86_64-$os" ;;
    aarch64|arm64) WP="arm64-$os"; if [ "$os" = linux ]; then BP=aarch64-linux; else BP="arm64-$os"; fi ;;
    *) os= ;;
  esac
  [ -n "$os" ] || { echo "no wasi-sdk and binaryen downloads for $(uname -s) $(uname -m): set WASI_SDK and WASM_OPT to your own" >&2; exit 1; }
  if [ -z "${WASI_SDK:-}" ]; then
    WASI_SDK="$PWD/$T/wasi-sdk-34.0-$WP"
    [ -d "$WASI_SDK" ] || curl -sSfL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-$WP.tar.gz" | tar xz -C "$T"
  fi
  if [ -z "${WASM_OPT:-}" ]; then
    WASM_OPT="$PWD/$T/binaryen-version_133/bin/wasm-opt"
    [ -x "$WASM_OPT" ] || curl -sSfL "https://github.com/WebAssembly/binaryen/releases/download/version_133/binaryen-version_133-$BP.tar.gz" | tar xz -C "$T"
  fi
fi
"$WASI_SDK/bin/clang" --version | head -1
"$WASM_OPT" --version

log "source: $(git log --oneline -1)"
# The firmware's version comes from `git describe`: CircuitPython's release tag, which a fork may lack.
if ! git describe --tags >/dev/null 2>&1; then
  echo "   no tag to name the version: git fetch --no-tags --filter=tree:0 https://github.com/adafruit/circuitpython refs/tags/11.0.1:refs/tags/11.0.1" >&2
fi

log "Python build packages"
if [ "${VENV:-1}" != 0 ]; then
  [ -x "$T/venv/bin/python3" ] || { python3 -m venv "$T/venv" && "$T/venv/bin/pip" install -q -r tools/requirements-build.txt; }
  export PATH="$PWD/$T/venv/bin:$PATH"
fi

log "mpy-cross and submodules"
make -C ../../mpy-cross -j"$JOBS" > "$T/logs/mpy-cross.log" 2>&1 || { tail -20 "$T/logs/mpy-cross.log"; exit 1; }
tools/fetch_submodules.sh $TARGETS > "$T/logs/submodules.log" 2>&1 || { tail -20 "$T/logs/submodules.log"; exit 1; }

log "builds: $(echo $TARGETS)"
for t in $TARGETS; do
  printf '   %-15s ' "$t"
  start=$(date +%s); d=$(tools/targets.sh dir "$t"); L="$T/logs/build-$t.log"; retried=""
  if ! make $(tools/targets.sh args "$t") WASI_SDK="$WASI_SDK" WASM_OPT="$WASM_OPT" -j"$JOBS" > "$L" 2>&1; then
    [ -d "$d/genhdr" ] || { echo "FAILED ($L)"; grep -n " error" "$L" | head; exit 1; }
    mv "$L" "${L%.log}.first.log"; rm -rf "$d/genhdr"; retried=" (built again: the first try failed, $(basename "${L%.log}.first.log"))"
    make $(tools/targets.sh args "$t") WASI_SDK="$WASI_SDK" WASM_OPT="$WASM_OPT" -j"$JOBS" > "$L" 2>&1 \
      || { echo "FAILED$retried ($L)"; grep -n " error" "$L" | head; exit 1; }
  fi
  echo "ok, $(( $(date +%s) - start )) s, $(wc -c < "$d/circuitpython.wasm" | tr -d ' ') bytes, in $d$retried"
done

[ "$TESTS" = 1 ] || { log "built: serve with python3 tools/serve.py 8000 and open http://localhost:8000/board.html"; exit 0; }
log "tests (tools/run_tests.sh)"
export TARGETS WASI_SDK
exec tools/run_tests.sh
