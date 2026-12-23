#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# A check of this machine for building and testing the simulator: each tool the builds and the tests need, present
# and working (not just installed: wasi-sdk compiles a WASI program, binaryen optimizes it, Node runs it, Electron
# opens headless and says whether it has JSPI).  It changes nothing, unless asked to download the two WebAssembly
# tools.  A minute or two.  From ports/wasm:
#   tools/check_tools.sh            check
#   tools/check_tools.sh --fetch    and download wasi-sdk 34 and binaryen 133 into build-tools/ if missing
#
# Where it looks (the settings tools/build_all.sh and tools/run_tests.sh take):
#   WASI_SDK        wasi-sdk 34 (default build-tools/wasi-sdk-34.0-<platform>, where tools/build_all.sh puts it)
#   WASM_OPT        binaryen 133's wasm-opt (default build-tools/binaryen-version_133/bin/wasm-opt)
#   NODE2           Node 26 or newer, for the JSPI and debugger tests (optional)
#   ELECTRON_DIR    Electron 33 with playwright-core (tools/setup_electron.sh DIR 33) (optional)
#   ELECTRON_DIR2   Electron 45 with playwright-core (tools/setup_electron.sh DIR 45) (optional)
#   CPWASM_BUNDLE_LIB  the Adafruit bundle's lib/ (optional: tools/run_tests.sh downloads one)
#
# Exit code 0: everything required works.  1: something required is missing or broken.
set -uo pipefail
cd "$(dirname "$0")/.."
T=build-tools
FETCH=0
[ "${1:-}" = "--fetch" ] && FETCH=1
pass=0; failed=0; optional=0
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; pass=$((pass + 1)); }
bad()  { printf '  \033[31m✗\033[0m %s\n' "$1"; failed=$((failed + 1)); }
opt()  { printf '  \033[33m–\033[0m %s\n' "$1"; optional=$((optional + 1)); }
head_() { printf '\n%s\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

head_ "The machine"
os=$(uname -s); arch=$(uname -m)
cpus=$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo '?')
if [ -r /proc/meminfo ]; then mem_gb=$(awk '/MemTotal/ {printf "%d", $2 / 1048576}' /proc/meminfo); else mem_gb=$(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1073741824 )); fi
mkdir -p "$T"
free_gb=$(df -Pk "$T" | awk 'NR == 2 {printf "%d", $4 / 1048576}')
ok "$os $arch, $cpus CPUs, ${mem_gb} GB memory"
# (Every target and every test have run in 3 GB of memory and about 18 GB of disk: below these it's slower or tight.)
if [ "${mem_gb:-0}" -ge 8 ]; then ok "memory: ${mem_gb} GB"
elif [ "${mem_gb:-0}" -ge 2 ]; then opt "memory: ${mem_gb} GB (it works, but 8 GB or more is comfortable with Electron)"
else bad "memory: ${mem_gb} GB (at least 2 GB)"; fi
if [ "${free_gb:-0}" -ge 20 ]; then ok "free disk here: ${free_gb} GB"
elif [ "${free_gb:-0}" -ge 10 ]; then opt "free disk here: ${free_gb} GB (enough for the builds and the tools; 20 GB or more is comfortable)"
else bad "free disk here: ${free_gb} GB (at least 10 GB: the builds, the tools, two Electrons)"; fi

head_ "Commands"
for c in git curl make tar unzip; do if have "$c"; then ok "$c"; else bad "$c: not found"; fi; done
if have cc || have gcc || have clang; then ok "a C compiler (CircuitPython's mpy-cross is built with it)"; else bad "a C compiler (cc, gcc or clang): not found"; fi
if have python3; then
  pv=$(python3 -c 'import sys; print("%d.%d" % sys.version_info[:2])')
  if python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)'; then ok "python3 $pv"; else bad "python3 $pv (3.9 or newer)"; fi
  if python3 -m venv "$TMP/venv" >/dev/null 2>&1 && "$TMP/venv/bin/pip" --version >/dev/null 2>&1; then ok "python3 -m venv makes a venv with pip"; else bad "python3 -m venv: can't make a venv with pip (on Debian and Ubuntu: apt install python3-venv)"; fi
else bad "python3: not found"; fi
if have node; then
  nv=$(node -p 'process.versions.node')
  if [ "${nv%%.*}" -ge 22 ]; then ok "node $nv"; else bad "node $nv (22 or newer)"; fi
else bad "node: not found (22 or newer)"; fi
if have npm; then ok "npm $(npm --version)"; else bad "npm: not found"; fi
if [ "$os" = Linux ]; then
  if have xvfb-run; then ok "xvfb-run (the page tests' display)"; else opt "xvfb-run: not found (only the page tests need it; on Debian and Ubuntu: apt install xvfb)"; fi
fi
# Some tests' own tools: without them those tests say they skip.
if have mkfs.exfat || [ -x /usr/sbin/mkfs.exfat ]; then ok "mkfs.exfat (the exFAT card test)"; else opt "mkfs.exfat, fsck.exfat: not found (the exFAT card test skips; apt install exfatprogs)"; fi
if have riscv64-unknown-elf-gcc; then ok "riscv64-unknown-elf-gcc (the ULP test)"; else opt "riscv64-unknown-elf-gcc: not found (the ULP test skips; apt install gcc-riscv64-unknown-elf)"; fi

head_ "The network (what the first build fetches)"
# (What the builds and the tests fetch, not the sites' front pages, which some proxies refuse.)
if timeout 60 git ls-remote https://github.com/adafruit/circuitpython refs/tags/11.0.1 2>/dev/null | grep -q 11.0.1; then ok "git reaches github.com (the submodules, CircuitPython's tag)"
else bad "git can't reach github.com (git ls-remote https://github.com/adafruit/circuitpython)"; fi
while IFS='|' read -r what u; do
  code=$(curl -sIL -o /dev/null -w '%{http_code}' --max-time 30 "$u" || echo 000)
  case $code in 2??) ok "$what reachable" ;; *) bad "$what: not reachable (HTTP $code from $u)" ;; esac
done <<'URLS'
GitHub's release downloads (the tools, the bundle)|https://github.com/WebAssembly/binaryen/releases/download/version_133/binaryen-version_133-x86_64-linux.tar.gz
npm's registry (Electron, playwright-core, the MCP server's packages)|https://registry.npmjs.org/playwright-core
PyPI (the build's Python packages)|https://pypi.org/simple/pip/
URLS

head_ "wasi-sdk 34 and binaryen 133"
case "$os" in Linux) o=linux ;; Darwin) o=macos ;; *) o= ;; esac
case "$arch" in
  x86_64|amd64) WP="x86_64-$o"; BP="x86_64-$o" ;;
  aarch64|arm64) WP="arm64-$o"; if [ "$o" = linux ]; then BP=aarch64-linux; else BP="arm64-$o"; fi ;;
  *) WP=; BP= ;;
esac
[ -z "$o" ] && WP= && BP=
WASI_SDK=${WASI_SDK:-${WP:+$PWD/$T/wasi-sdk-34.0-$WP}}
WASM_OPT=${WASM_OPT:-$PWD/$T/binaryen-version_133/bin/wasm-opt}
if [ "$FETCH" = 1 ] && [ -n "$WP" ]; then
  [ -d "$WASI_SDK" ] || { echo "  fetching wasi-sdk-34.0-$WP"; curl -sSfL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-$WP.tar.gz" | tar xz -C "$T"; }
  [ -x "$WASM_OPT" ] || { echo "  fetching binaryen-version_133-$BP"; curl -sSfL "https://github.com/WebAssembly/binaryen/releases/download/version_133/binaryen-version_133-$BP.tar.gz" | tar xz -C "$T"; }
fi
if [ -z "$WP" ]; then bad "no wasi-sdk and binaryen downloads for $os $arch: set WASI_SDK and WASM_OPT to your own"
else
  tools_ok=1
  if [ -x "$WASI_SDK/bin/clang" ]; then
    v=$(head -1 "$WASI_SDK/VERSION" 2>/dev/null)
    if [ "$v" = 34.0 ]; then ok "wasi-sdk $v at $WASI_SDK"; else bad "wasi-sdk at $WASI_SDK is ${v:-of an unknown version}, not 34.0"; tools_ok=0; fi
  else
    if [ "$FETCH" = 1 ]; then bad "wasi-sdk: not at $WASI_SDK"; else opt "wasi-sdk: not at $WASI_SDK yet (tools/build_all.sh downloads it; --fetch downloads it now)"; fi
    tools_ok=0
  fi
  if [ -x "$WASM_OPT" ]; then
    v=$("$WASM_OPT" --version 2>/dev/null)
    case $v in *"version 133"*) ok "binaryen: $v" ;; *) bad "wasm-opt at $WASM_OPT is ${v:-unknown}, not version 133"; tools_ok=0 ;; esac
  else
    if [ "$FETCH" = 1 ]; then bad "binaryen: no wasm-opt at $WASM_OPT"; else opt "binaryen: not at $WASM_OPT yet (tools/build_all.sh downloads it; --fetch downloads it now)"; fi
    tools_ok=0
  fi
  if [ "$tools_ok" = 1 ] && have node; then
    # A WASI program: compiled, optimized, run (what the port's build does, in small).
    printf '#include <stdio.h>\nint main(void) { printf("hello from wasi-sdk\\n"); return 0; }\n' > "$TMP/hello.c"
    if "$WASI_SDK/bin/clang" --target=wasm32-wasip1 -O2 -o "$TMP/hello.wasm" "$TMP/hello.c" 2> "$TMP/cc.log"; then ok "wasi-sdk compiles a C program to WebAssembly"
    else bad "wasi-sdk couldn't compile a C program: $(head -2 "$TMP/cc.log")"; fi
    if [ -f "$TMP/hello.wasm" ] && "$WASM_OPT" -O2 "$TMP/hello.wasm" -o "$TMP/hello.opt.wasm" 2> "$TMP/opt.log"; then ok "wasm-opt optimizes it"
    else bad "wasm-opt couldn't optimize it: $(head -2 "$TMP/opt.log" 2>/dev/null)"; fi
    if [ -f "$TMP/hello.opt.wasm" ]; then
      out=$(node --no-warnings -e '
        const { WASI } = require("node:wasi"); const fs = require("node:fs");
        const wasi = new WASI({ version: "preview1" });
        WebAssembly.instantiate(fs.readFileSync(process.argv[1]), wasi.getImportObject()).then(({ instance }) => wasi.start(instance));' "$TMP/hello.opt.wasm" 2>&1)
      if [ "$out" = "hello from wasi-sdk" ]; then ok "node runs it: \"$out\""; else bad "node couldn't run it: $out"; fi
    fi
  fi
fi

head_ "Node 26 for the JSPI and debugger tests (NODE2, optional)"
if [ -n "${NODE2:-}" ]; then
  if [ -x "$NODE2" ]; then
    r=$("$NODE2" -p '`${process.versions.node} ${typeof WebAssembly.Suspending}`' 2>&1)
    case $r in 2[6-9].*" function"|[3-9][0-9].*" function") ok "NODE2: node ${r% *}, with JSPI" ;; *) bad "NODE2: node ${r% *}: no JSPI (the second runtime needs Node 26 or newer)" ;; esac
  else bad "NODE2=$NODE2: not an executable"; fi
else opt "NODE2 not set (the second runtime's Node: 26 or newer, with JSPI)"; fi

head_ "Electron for the page tests (optional)"
electron_check() {   # $1 the setting's name, $2 the folder, $3 the version expected, $4 JSPI expected (yes/no)
  local name=$1 dir=$2 want=$3 jspi=$4
  if [ -z "$dir" ]; then opt "$name not set (tools/setup_electron.sh DIR $want)"; return; fi
  if [ ! -d "$dir/node_modules/electron" ] || [ ! -d "$dir/node_modules/playwright-core" ]; then bad "$name=$dir: no electron and playwright-core there (tools/setup_electron.sh $dir $want)"; return; fi
  # Its program, there?  (npm's install of electron downloads a zip and unpacks it into dist/; an
  # interrupted download, or a broken one in its cache, leaves dist/ without it.)
  local exe; exe=$(cd "$dir" && node -p "require('electron')" 2>/dev/null)
  if [ -z "$exe" ] || [ ! -x "$exe" ]; then
    bad "$name=$dir: Electron's install is incomplete (its program isn't in node_modules/electron/dist/). To install it again:"
    echo "          rm -rf $dir/node_modules/electron ${XDG_CACHE_HOME:-~/.cache}/electron"
    echo "          tools/setup_electron.sh $dir $want"
    return
  fi
  cat > "$TMP/main.cjs" <<'EOF'
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL('data:text/html,<title>check</title>'));
EOF
  cat > "$TMP/drive.mjs" <<'EOF'
import { createRequire } from 'node:module';
const require = createRequire(process.argv[2] + '/package.json');
const { _electron: electron } = require('playwright-core');
// (A first launch on a fresh machine can be slow: up to two minutes, not Playwright's default 30 s.)
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', process.argv[3]], timeout: 120000 });
const page = await app.firstWindow();
console.log('CHECK ' + JSON.stringify(await page.evaluate(() => ({ chrome: (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1], jspi: typeof WebAssembly.Suspending === 'function' }))));
console.log('ELECTRON ' + await app.evaluate(({ app }) => process.versions.electron));
await app.close();
EOF
  local run=(node "$TMP/drive.mjs" "$dir" "$TMP/main.cjs")
  [ "$os" = Linux ] && [ -z "${DISPLAY:-}" ] && have xvfb-run && run=(xvfb-run -a -s "-screen 0 1280x1024x24" "${run[@]}")
  local log="$TMP/electron-$name.log" out info ver tries
  for tries in 1 2; do                     # (once more if the first fails: a cold first launch)
    # (All of it to the log: xvfb-run puts the program's errors in with its output.)
    timeout 180 "${run[@]}" > "$log" 2>&1
    info=$(grep -m1 '^CHECK ' "$log"); ver=$(grep -m1 '^ELECTRON ' "$log"); ver=${ver#ELECTRON }
    case $info in *'"jspi":'*) break ;; esac
  done
  case $info in
    *'"jspi":true'*) got=yes ;;
    *'"jspi":false'*) got=no ;;
    *)
      bad "$name=$dir: Electron didn't open headless, twice. What it said:"
      # Its own messages, without stack frames and Playwright's call log.
      # The lines that name the problem (Playwright's, and Electron's own, which Playwright passes on:
      # a missing shared library, the sandbox, a timeout), once each; else the log's end.
      local said; said=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -v '<launching>' | grep -i -E 'error|failed|fatal|cannot|not found|denied|sandbox|shared librar|ENOENT|timed? ?out' | sed "s/^ *'//; s/',\?$//" | awk '!seen[$0]++' | head -8)
      [ -n "$said" ] || said=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -v '^\s*at \|^\s*$\|^CHECK \|^ELECTRON ' | tail -8)
      echo "$said" | sed 's/^/        /'
      [ -s "$log" ] || echo "        (nothing: is DISPLAY set to a display that isn't there? DISPLAY=${DISPLAY:-unset})"
      echo "        To see more, run Electron yourself (Ctrl-C to stop):"
      echo "          xvfb-run -a $dir/node_modules/electron/dist/electron --no-sandbox --disable-gpu --enable-logging about:blank"
      return ;;
  esac
  local chrome=$(echo "$info" | sed 's/.*"chrome":"\([0-9]*\)".*/\1/')
  if [ "${ver%%.*}" = "$want" ] && [ "$got" = "$jspi" ]; then ok "$name: Electron $ver (Chromium $chrome) opens headless; JSPI $got, as the tests expect"
  else bad "$name: Electron $ver (Chromium $chrome), JSPI $got: expected Electron $want, JSPI $jspi"; fi
}
electron_check ELECTRON_DIR "${ELECTRON_DIR:-}" 33 no
electron_check ELECTRON_DIR2 "${ELECTRON_DIR2:-}" 45 yes

head_ "The Adafruit bundle (CPWASM_BUNDLE_LIB, optional)"
if [ -n "${CPWASM_BUNDLE_LIB:-}" ]; then
  n=$(ls "$CPWASM_BUNDLE_LIB" 2>/dev/null | grep -c '^adafruit_')
  if [ "$n" -gt 100 ]; then ok "CPWASM_BUNDLE_LIB: $n adafruit_ libraries"; else bad "CPWASM_BUNDLE_LIB=$CPWASM_BUNDLE_LIB: $n adafruit_ libraries (the bundle's lib/ has hundreds)"; fi
else opt "CPWASM_BUNDLE_LIB not set (tools/run_tests.sh downloads the bundle the tests use)"; fi

printf '\n== %d working, %d broken or missing, %d optional not set up\n' "$pass" "$failed" "$optional"
[ "$failed" -eq 0 ] && echo "== ready" || echo "== not ready: fix what's marked ✗"
exit $(( failed > 0 ))
