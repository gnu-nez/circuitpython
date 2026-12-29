#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Every test of the simulator, against its built targets: the one list CI runs (.github/workflows/wasm-port.yml, once
# per runtime) and anyone can run locally.
#   tools/run_tests.sh                              (from ports/wasm, every target built: tools/targets.sh)
#   TARGETS="standard magtag" tools/run_tests.sh    those targets' tests only
#   MCP_TEST=1 tools/run_tests.sh                   + the MCP server's end-to-end test (npm install in mcp/)
#   ELECTRON_DIR=~/electron45 tools/run_tests.sh    + the page tests in Electron (a folder with electron and
#                                                   playwright-core installed; Linux: xvfb-run)
#   CPWASM_BROWSER=firefox ELECTRON_DIR=~/pw tools/run_tests.sh --pages
#                                                   the page tests alone, in Firefox (or webkit, Safari's engine; or
#                                                   chromium, with CPWASM_BROWSER_PATH a Chrome): Playwright's builds
#                                                   (npx playwright-core install firefox webkit), playwright-core in
#                                                   ELECTRON_DIR (sim_tests/browser/browser.mjs)
#   tools/run_tests.sh --list                       the test files it runs, one per line
#   SHARD=2/3 tools/run_tests.sh                    the second of three shares of the list (CI runs each in a job of
#                                                   its own): each test goes to the share with the least time so far,
#                                                   in the list's order, by tools/test_times.txt's seconds (5 for a
#                                                   test it doesn't name), so every share makes the same split; the
#                                                   shares must run with the same settings (TARGETS, MCP_TEST, ...)
#   SHARD=2/3 tools/run_tests.sh --plan             which tests that share would run, and its estimated time, without
#                                                   running them (no SHARD: every test)
# The tests that need every target (MCP, the pages) run only when every target is tested.
#
# Settings: CPWASM_BUNDLE_LIB (the Adafruit bundle's lib folder; else the bundle the tests were verified with is
# downloaded into build-tools/), RESULTS (where each test's output and the journal go; test-results/),
# TEST_TIMEOUT (seconds per test, 1200).  A rerun resumes: tests that passed for the same commit and runtime are
# reported from the journal, not run again (RESUME=0 runs them all; FRESH=1 forgets them first).
#
# Needs: node >= 22, python3, gcc (the maths and ULP tests), git, make; for some tests mkfs.exfat and fsck.exfat
# (exfatprogs), riscv64-unknown-elf-gcc (gcc-riscv64-unknown-elf) and WASI_SDK (the fidelity gate's settings
# audit, as for a build); a test whose tool is missing says it skips.  Exit status 1 if any test failed.
set -uo pipefail
cd "$(dirname "$0")/.."
SELF=tools/run_tests.sh
BUNDLE_DATE=20261106                    # the Adafruit library bundle the tests were verified with
ALL=$(tools/targets.sh)
TARGETS=${TARGETS:-$ALL}
RESULTS=${RESULTS:-test-results}
PAGES="board_page fat_page fat_persist custom_builder realpins_page webcam_page libinstall_page isolation_page memory_page storage_page site_page release_page"
HELPERS="flaky_part worker_lines browser png"   # (sim_tests/browser's modules the page tests import: not tests)

PAGES_ONLY=0
[ "${1:-}" = --pages ] && PAGES_ONLY=1
PLAN=0
[ "${1:-}" = --plan ] && PLAN=1
BROWSER=${CPWASM_BROWSER:-electron}
if [ "${1:-}" = --list ]; then
  grep -oE '(sim_tests/[A-Za-z0-9_./-]+/|tests/|mcp/)test_[A-Za-z0-9_]+\.mjs' "$SELF" | sort -u
  for p in $PAGES; do echo "sim_tests/browser/$p.mjs"; done
  exit 0
fi

log() { printf '\n== %s\n' "$*"; }
has() { case " $TARGETS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
for t in $TARGETS; do
  d=$(tools/targets.sh dir "$t") || exit 2
  [ $PLAN = 1 ] || [ -f "$d/circuitpython.wasm" ] || { echo "$t isn't built ($d/circuitpython.wasm): make $(tools/targets.sh args "$t")" >&2; exit 2; }
done
all=1; for t in $ALL; do has "$t" || all=0; done

# The start-up window (a board's 1 s in which a reset means safe mode) skipped: the tests start at once.  The
# safe-mode and status LED tests wait for it where they test it.
export CPWASM_SAFE_MODE_WAIT=0
if [ -z "${CPWASM_BUNDLE_LIB:-}" ] && [ $PLAN = 0 ]; then
  B="build-tools/adafruit-circuitpython-bundle-py-$BUNDLE_DATE"
  if [ ! -d "$B/lib" ]; then
    log "the Adafruit bundle the tests use ($BUNDLE_DATE), into build-tools/"
    mkdir -p build-tools
    curl -sSfL -o build-tools/bundle.zip \
      "https://github.com/adafruit/Adafruit_CircuitPython_Bundle/releases/download/$BUNDLE_DATE/adafruit-circuitpython-bundle-py-$BUNDLE_DATE.zip" \
      && unzip -q -o build-tools/bundle.zip -d build-tools && rm build-tools/bundle.zip || { echo "the bundle's download failed" >&2; exit 2; }
  fi
  export CPWASM_BUNDLE_LIB="$PWD/$B/lib"
fi

status=0
electron_version() { node -e "console.log(require('$1/node_modules/electron/package.json').version)" 2>/dev/null || echo '?'; }
pw_version() { node -e "const b = require('$ELECTRON_DIR/node_modules/playwright-core/browsers.json').browsers.find((x) => x.name === '$1'); console.log(b?.browserVersion || '?')" 2>/dev/null || echo '?'; }
# The page tests' browser: electron<version> (no ELECTRON_DIR: electronnone, no page tests), or firefox<version> etc.
browser_label() {
  [ -n "${ELECTRON_DIR:-}" ] || { echo electronnone; return; }
  case $BROWSER in
    electron) echo "electron$(electron_version "$ELECTRON_DIR")" ;;
    chromium) if [ -n "${CPWASM_BROWSER_PATH:-}" ]; then echo "chrome$("$CPWASM_BROWSER_PATH" --version | grep -oE '[0-9][0-9.]+' | head -1)"; else echo "chromium$(pw_version chromium)"; fi ;;
    *) echo "$BROWSER$(pw_version "$BROWSER")" ;;
  esac
}
# The journal: each finished test, for this commit and runtime ($RESULTS/<commit>-<node>-<electron>.tsv: label, 0
# passed or 1 failed, its result line, its seconds: tools/test_times.py reads them).  A new commit, Node or Electron
# gets a new one (a share of the list, its own: -share<i>-of-<n>).
# SHARD=i/n: this run's share of the list (above).  mine LABEL: 0 if the test is this share's.  Every test is weighed,
# whichever share it falls to, so each share's run makes the same split.
TIMES=tools/test_times.txt
SHARD=${SHARD:-}; shard_i=0; shard_n=0; planned=0; planned_s=0
if [ -n "$SHARD" ]; then
  if [[ $SHARD =~ ^([0-9]+)/([0-9]+)$ ]] && [ "${BASH_REMATCH[1]}" -ge 1 ] && [ "${BASH_REMATCH[1]}" -le "${BASH_REMATCH[2]}" ]; then
    shard_i=${BASH_REMATCH[1]}; shard_n=${BASH_REMATCH[2]}
  else echo "SHARD is i/n, with 1 <= i <= n: $SHARD" >&2; exit 2; fi
  shard_load=(); for ((k = 0; k < shard_n; k++)); do shard_load[k]=0; done
fi
key="$(git rev-parse --short HEAD 2>/dev/null || echo nogit)-node$(node --version)-$(browser_label)"
[ "$shard_n" = 0 ] || key="$key-share$shard_i-of-$shard_n"
mkdir -p "$RESULTS"
journal="$RESULTS/$key.tsv"
[ "${FRESH:-0}" = 1 ] && rm -f "$journal"
[ -f "$journal" ] && [ "${RESUME:-1}" = 1 ] && echo "   (resuming: $(awk -F'\t' '$2==0' "$journal" | wc -l | tr -d ' ') tests passed in an earlier run of this commit and runtime: shown, not run again)"
passed_before() { [ "${RESUME:-1}" = 1 ] && [ -f "$journal" ] && awk -F'\t' -v l="$1" '$1==l && $2==0 {f=1} END {exit !f}' "$journal"; }
earlier() { awk -F'\t' -v l="$1" '$1==l && $2==0 {o=$3} END {print o}' "$journal"; }
record() { printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$((SECONDS - t0))" >> "$journal"; [ "$2" = 0 ] || failures+=("$1"); }
failures=()
weight() { awk -F'\t' -v l="$1" '!/^#/ && $1 == l {print $2; f = 1; exit} END {if (!f) print 5}' "$TIMES" 2>/dev/null || echo 5; }
mine() {
  local w k best=0
  w=$(weight "$1")
  if [ "$shard_n" != 0 ]; then
    for ((k = 1; k < shard_n; k++)); do [ "${shard_load[k]}" -lt "${shard_load[best]}" ] && best=$k; done
    shard_load[best]=$(( shard_load[best] + w ))
    [ $(( best + 1 )) = "$shard_i" ] || return 1
  fi
  [ $PLAN = 1 ] || return 0
  printf '   %-48s %s s\n' "$1" "$w"; planned=$((planned + 1)); planned_s=$((planned_s + w)); return 1   # (planned, not run)
}
logname() { echo "$RESULTS/$key-$(echo "$1" | tr -c 'A-Za-z0-9\n' '-' | tr -s '-' | sed 's/-$//').log"; }
# A fresh Electron profile: wait (up to 10 s) for the last test's Electron to exit, then clear it (an Electron still
# closing writes to it, and a clear that fails leaves the last test's settings behind).
fresh_profile() {
  local i; for i in $(seq 1 20); do pgrep -f "electron.*--remote-debugging-port" >/dev/null 2>&1 || break; sleep 0.5; done
  rm -rf "$HOME/.config/Electron" 2>/dev/null || { sleep 1; rm -rf "$HOME/.config/Electron"; }
}
# A time limit on each test: one that doesn't end is recorded as failed, "timed out", and the run goes on.  (Without
# coreutils' timeout, as on macOS, the tests run without one.)
TEST_TIMEOUT=${TEST_TIMEOUT:-1200}
limited() { if command -v timeout >/dev/null; then timeout -k 15 "$TEST_TIMEOUT" "$@"; else "$@"; fi; }

# A suite (sim_tests/run_all.sh): its last line is its result.  Its whole output is kept, and a failing test is
# shown with what it expected and what it got.
suite() {
  mine "$1" || return 0; t0=$SECONDS
  printf '   %-48s ' "$1"; if passed_before "$1"; then echo "$(earlier "$1")  (earlier run)"; return; fi
  local label=$1 st=0 rc=0 full out; shift
  full=$(limited "$@" 2>/dev/null) || { rc=$?; st=1; }
  [ "$rc" = 124 ] && full="$full"$'\n'"== timed out after $TEST_TIMEOUT s (it didn't end)"
  out=$(echo "$full" | tail -1); echo "$out"
  echo "$full" > "$(logname "suite-$label")"
  case $out in *" 0 failed"*|*"passed."*|*"PASSED"*) ;; *) st=1; echo "$full" | grep -A2 '^FAIL' | grep -v '^--$' | cut -c1-400 | sed 's/^/      /' ;; esac
  record "$label" $st "$out"; [ $st = 0 ] || status=1
}
# A node test: its PASS and FAIL lines counted; "== skipped: why" (a tool it needs is missing) recorded as skipped.
node_test() {
  mine "$1" || return 0; t0=$SECONDS
  printf '   %-48s ' "$1"; if passed_before "$1"; then echo "$(earlier "$1")  (earlier run)"; return; fi
  local label=$1 st=0 out why p f rc; shift
  out=$( { limited node "$@" 2>&1; echo "__exit $?"; } | grep -v "ExperimentalWarning\|trace-warnings")
  rc=$(echo "$out" | sed -n 's/^__exit //p')
  out=$(echo "$out" | grep -v '^__exit ')
  if [ "$rc" = 124 ]; then out="$out"$'\n'"FAIL timed out after $TEST_TIMEOUT s (it didn't end)"
  # A test that ends otherwise than by its own exit, without a FAIL to say why (a crash, a signal): its last lines.
  elif [ "$rc" != 0 ] && ! echo "$out" | grep -q '^FAIL'; then
    out="$out"$'\n'"FAIL ended with status $rc before its checks were done; its last lines: $(echo "$out" | tail -3 | tr '\n' '|' | cut -c1-300)"
  fi
  echo "$out" > "$(logname "$label")"
  if echo "$out" | grep -q '^== skipped'; then
    why=$(echo "$out" | grep '^== skipped' | head -1 | sed 's/^== //'); echo "$why"; record "$label" 0 "$why"; return
  fi
  p=$(echo "$out" | grep -c '^PASS' || true); f=$(echo "$out" | grep -c '^FAIL' || true)
  echo "$p passed, $f failed"
  [ "$f" = 0 ] && [ "$p" != 0 ] || { st=1; echo "$out" | grep '^FAIL' | cut -c1-200 | sed 's/^/      /'; }
  record "$label" $st "$p passed, $f failed"; [ $st = 0 ] || status=1
}
# A command that passes by its exit status.
cmd_test() {
  mine "$1" || return 0; t0=$SECONDS
  printf '   %-48s ' "$1"; if passed_before "$1"; then echo "$(earlier "$1")  (earlier run)"; return; fi
  local label=$1 out; shift
  local run=(limited); declare -F "$1" >/dev/null && run=()      # (a function here: no time limit)
  if out=$("${run[@]}" "$@" 2>&1); then echo "ok"; record "$label" 0 "ok"
  else echo "FAILED"; echo "$out" | tail -5 | sed 's/^/      /'; record "$label" 1 "failed"; status=1; fi
  echo "$out" > "$(logname "$label")"
}
# Every JavaScript and Python file of the port parses (the tests run most, not all: a page module or a demo only one
# path loads, an MCP tool rarely called).  The files that don't are named.
syntax_check() {
  local bad=0 f
  for f in $(git ls-files '*.mjs' '*.js' '*.cjs' | grep -v '^lib/'); do node --check "$f" 2>/dev/null || { echo "doesn't parse: $f"; bad=1; }; done
  for f in $(git ls-files '*.py' | grep -v '^lib/'); do python3 -c 'import ast, sys; ast.parse(open(sys.argv[1]).read())' "$f" 2>/dev/null || { echo "doesn't parse: $f"; bad=1; }; done
  return $bad
}
# A page test in Electron, or CPWASM_BROWSER's browser (xvfb-run where there is one): its last "== " line is its result
# ("== skipped: why", what the browser can't do, recorded as skipped).
page_test() {
  local label=$1 pt=$2 out plog; shift 2
  mine "$label" || return 0; t0=$SECONDS
  printf '   %-48s ' "$label"
  if passed_before "$label"; then echo "$(earlier "$label")  (earlier run)"; return; fi
  local run=(node "sim_tests/browser/$pt.mjs" "$@"); command -v xvfb-run >/dev/null && run=(xvfb-run -a "${run[@]}")
  plog=$(logname "$pt")
  # A fresh Electron profile for each: with one left from an earlier run the page test's frame-gap check failed 6
  # times in 6 on an ARM64 machine; cleared, 11 of 15 passed.
  fresh_profile
  ELECTRON_DIR="$ELECTRON_DIR" limited "${run[@]}" > "$plog" 2>&1; [ $? = 124 ] && echo "== timed out after $TEST_TIMEOUT s (it didn't end)" >> "$plog"
  out=$(grep -v "ERROR:\|WARNING:" "$plog" | grep '^== ' | tail -1); echo "$out"
  case $out in *"all passed"*|"== skipped"*) record "$label" 0 "$out" ;;
    *) record "$label" 1 "$out"; status=1; grep '^FAIL' "$plog" | cut -c1-300 | sed 's/^/      /' ;; esac
}

# Every test file in the list: one that isn't would never run here, nor in CI.
log "the list: every test in sim_tests and tests named in $SELF"
listed=$("$SELF" --list)
unlisted=""
for f in $(find sim_tests tests -name 'test_*.mjs' -not -path 'sim_tests/browser/*' | sort) $(ls sim_tests/browser/*.mjs); do
  case " $HELPERS " in *" $(basename "$f" .mjs) "*) continue ;; esac
  echo "$listed" | grep -qxF "$f" || unlisted="$unlisted $f"
done
if [ -n "$unlisted" ]; then echo "   not in $SELF:$unlisted"; status=1; failures+=("the list"); else echo "   all $(echo "$listed" | wc -l | tr -d ' ') listed"; fi

# The temp directory as the tests find it: they must leave it so (each removes what it makes: sim_tests' tmpdir module).
TMP_BEFORE=$(ls -A "${TMPDIR:-/tmp}" | sort)

if [ "$BROWSER" = electron ]; then log "tests: Node $(node --version)${ELECTRON_DIR:+, Electron $(electron_version "$ELECTRON_DIR")}; targets: $TARGETS"
else log "tests: Node $(node --version), the pages in $(browser_label)$([ $PAGES_ONLY = 1 ] && echo ' (the page tests alone)'); targets: $TARGETS"; fi
if [ $PAGES_ONLY = 0 ]; then
cmd_test "the pin tables up to date" node tools/gen-pin-tables.mjs --check
node_test "CI's list of files no build reads" sim_tests/ci/test_firmware_inputs.mjs
node_test "CI's shares of the tests" sim_tests/ci/test_shares.mjs
cmd_test "every JavaScript and Python file parses" syntax_check
if has standard; then
  rm -rf build-standard; ln -s build-standard-sdk34 build-standard      # the port's own tests expect this name
  suite "port test test_standard" node tests/test_standard.mjs
  suite "port test test_hardware" node tests/test_hardware.mjs
  suite "port test test_repl" node tests/test_repl.mjs
  rm build-standard
  suite "generic (standard)" sim_tests/run_all.sh build-standard-sdk34
  node_test "REPL, input(), boot.py, boot_out.txt" sim_tests/repl/test_repl_input.mjs build-standard-sdk34/circuitpython.wasm
  node_test "sys.stdin.read() and readline() wait for input" sim_tests/repl/test_stdin_read.mjs build-standard-sdk34/circuitpython.wasm
  node_test "an error that nothing handles" sim_tests/repl/test_error_nothing_handles.mjs
  node_test "the C stack measured from its top" sim_tests/repl/test_stack_top.mjs
  node_test "JSPI: suspending where the VM can't pause" sim_tests/jspi/test_nested_pause.mjs build-standard-sdk34/circuitpython.wasm
  node_test "the FAT drive: the host's access, drive images" sim_tests/fat/test_fat_host.mjs
  node_test "the browser's file system (WASI's errors)" sim_tests/wasi/test_memfs.mjs
  node_test "logic analyzer: directives in imported modules" sim_tests/analyzer/test_module_directives.mjs
  node_test "logic analyzer: the PIO emulator" sim_tests/analyzer/test_pio_emu.mjs
  node_test "custom boards: the file, its checks, MCP and the runner" sim_tests/custom/test_custom_board.mjs
  has magtag && node_test "logic analyzer: recording and decoding" sim_tests/analyzer/test_recorder.mjs
  node_test "logic analyzer: directives in comments" sim_tests/analyzer/test_directives.mjs
fi
has browser && suite "generic (browser)" sim_tests/run_all.sh build-browser-sdk34
if has magtag; then
  if ! mine "MagTag, three panels"; then :
  elif passed_before "MagTag, three panels"; then printf '   %-48s %s  (earlier run)\n' "MagTag, three panels" "$(earlier "MagTag, three panels")"
  else
    t0=$SECONDS
    printf '   %s\n' "MagTag, three panels:"; panels=$(sim_tests/boards/adafruit_magtag_2.9_grayscale/run_all_panels.sh) || true
    echo "$panels" | sed 's/^/      /'; echo "$panels" > "$(logname "MagTag, three panels")"
    # (Its result on a line of its own as well, as every test's: tools/test_times.py times a test by that line.)
    if [ "$(echo "$panels" | grep -c ' 0 failed')" = 3 ]; then record "MagTag, three panels" 0 "$(echo "$panels" | sed 's/  */ /g' | paste -sd'/' -)"
      printf '   %-48s %s\n' "MagTag, three panels" "3 panels passed"
    else record "MagTag, three panels" 1 "failed"; status=1; printf '   %-48s %s\n' "MagTag, three panels" "FAILED"; fi
  fi
  node_test "MagTag test_speaker" sim_tests/boards/adafruit_magtag_2.9_grayscale/test_speaker.mjs
  node_test "MagTag test_alarms" sim_tests/boards/adafruit_magtag_2.9_grayscale/test_alarms.mjs
  node_test "MagTag test_waveform" sim_tests/boards/adafruit_magtag_2.9_grayscale/test_waveform.mjs
  node_test "MagTag: eFuse keys, hmac and cryptography" sim_tests/boards/adafruit_magtag_2.9_grayscale/test_hardwarekey.mjs
fi
if has cpx; then
  suite "CPX" sim_tests/run_all.sh build-circuitplayground_express-standard sim_tests/boards/circuitplayground_express
  node_test "CPX parts: Crickit" sim_tests/boards/circuitplayground_express/test_crickit.mjs
  node_test "CPX parts: two boards" sim_tests/boards/circuitplayground_express/test_two_boards.mjs
  node_test "CPX: board speed" sim_tests/boards/circuitplayground_express/test_speed.mjs
  node_test "CPX: IR hold" sim_tests/boards/circuitplayground_express/test_ir_hold.mjs
fi
# (The tests below use several boards each: the PyPortal's build stands for them all here, as these run when every
# target is built.)
if has pyportal; then
  suite "PyPortal" sim_tests/run_all.sh build-adafruit_pyportal-browser sim_tests/boards/adafruit_pyportal
  node_test "PyPortal parts: SD card and MP3" sim_tests/boards/adafruit_pyportal/test_sd_mp3.mjs
  node_test "PyPortal parts: sensors" sim_tests/boards/adafruit_pyportal/test_sensors.mjs
  node_test "network backends" sim_tests/net/test_backends.mjs
  node_test "network stand-ins (the Learning Guides' services, offline)" sim_tests/net/test_standins.mjs
  node_test "the stand-ins' replies, for the fields each guide reads" sim_tests/net/test_standin_services.mjs
  node_test "a program as a server (socketpool, the host's visitors)" sim_tests/net/test_server.mjs
  node_test "the board's own access point, raw sockets and ping" sim_tests/net/test_ap_raw.mjs
  node_test "real pins over USB: outputs mirrored through a raw REPL" sim_tests/realpins/test_mirror.mjs
  node_test "Pico 2 W: OneWire (a DS18B20)" sim_tests/boards/raspberry_pi_pico2_w/test_onewire.mjs
  node_test "Pico 2 W: an MCP9808, a PCF8523, an SD card, PWM audio" sim_tests/boards/raspberry_pi_pico2_w/test_parts.mjs
  node_test "Pico 2 W: an SSD1327, an AW9523, an IS31FL3731, an MCP2515" sim_tests/boards/raspberry_pi_pico2_w/test_parts2.mjs
  node_test "Pico 2 W: picogame on an ST7789" sim_tests/boards/raspberry_pi_pico2_w/test_picogame.mjs
  node_test "Pico 2 W: a full build's modules (CircuitPython's own tests)" sim_tests/boards/raspberry_pi_pico2_w/test_modules.mjs
  node_test "CircuitPython's own audio: what the host hears" sim_tests/audio/test_audio_c.mjs
  node_test "watchdog: each chip family's rules" sim_tests/watchdog/test_watchdog.mjs
  node_test "countio and frequencyio: edges in time" sim_tests/countio/test_countio.mjs
  node_test "analogbufio: analog levels in time; keypad_demux" sim_tests/analogbufio/test_analogbufio.mjs
  node_test "i2ctarget: the board as an I2C target" sim_tests/i2ctarget/test_i2ctarget.mjs
  node_test "spitarget: the board as an SPI target" sim_tests/spitarget/test_spitarget.mjs
  node_test "ps2io: a PS/2 keyboard" sim_tests/ps2io/test_ps2io.mjs
  node_test "exFAT cards (an mkfs.exfat image, fsck.exfat after)" sim_tests/sdcard/test_exfat.mjs
  node_test "the SD slot in SPI mode: adafruit_sdcard" sim_tests/sdcard/test_sd_spi.mjs
  node_test "cyw43: the Pico 2 W's Wi-Fi chip (CywPin, power management)" sim_tests/cyw43/test_cyw43.mjs
  node_test "espidf: the MagTag's ESP-IDF module" sim_tests/espidf/test_espidf.mjs
  node_test "the OV5640 camera and imagecapture (RGB565, YUV, JPEG)" sim_tests/camera/test_ov5640.mjs
  node_test "the NeoKey 1x4 (seesaw)" sim_tests/neokey/test_neokey.mjs
  node_test "sharpdisplay: a Sharp Memory LCD" sim_tests/sharp/test_sharpdisplay.mjs
  node_test "rgbmatrix: a HUB75 panel (Protomatter)" sim_tests/rgbmatrix/test_rgbmatrix.mjs
  node_test "mdns: two boards on the simulated LAN" sim_tests/mdns/test_mdns.mjs
  node_test "the network modules' names, values and messages against CircuitPython's (MagTag, Pico 2 W)" sim_tests/net/test_net_api.mjs
  node_test "_bleio: HCI and native, an AirLift part" sim_tests/ble/test_bleio_hci.mjs
  node_test "usb_host: a USB keyboard, usb.core and the keyboard workflow" sim_tests/usb_host/test_usb_host.mjs
  node_test "max3421e: a MAX3421E's USB keyboard" sim_tests/max3421e/test_max3421e.mjs
  node_test "espcamera: the MagTag's camera" sim_tests/espcamera/test_espcamera.mjs
  node_test "canio: the MagTag's CAN, between boards" sim_tests/canio/test_canio.mjs
  node_test "espnow: two MagTags on the air" sim_tests/espnow/test_espnow.mjs
  node_test "riscv-tests on the ULP's RV32IMC interpreter" sim_tests/riscv/test_riscv_tests.mjs
  node_test "espulp: a ULP-RISC-V program, memorymap" sim_tests/espulp/test_espulp.mjs
  node_test "espulp: ULPAlarm from deep sleep" sim_tests/espulp/test_espulp_deep.mjs
  node_test "ESP-IDF's FSM hardware tests on the ULP-FSM interpreter" sim_tests/ulp_fsm/test_fsm_espidf.mjs
  node_test "espulp: the FSM co-processor (ULP() as on a board)" sim_tests/espulp/test_espulp_fsm.mjs
  node_test "usb_audio on the Bluefruit: enable's rules, the host's rate, microphone and speaker" sim_tests/usb_audio/test_usb_audio.mjs
  node_test "usb_audio on the Pico 2 W (RP2)" sim_tests/usb_audio/test_usb_audio.mjs raspberry_pi_pico2_w
  node_test "usb_audio: the CPB Morse guide, as published and corrected" sim_tests/usb_audio/test_usb_audio_morse.mjs
  node_test "floppyio: the drive model's MFM encoder against the IBM format" sim_tests/floppyio/test_mfm_track.mjs
  node_test "floppyio on the Pico 2 W (RP2): adafruit_floppy, sectors, a bad CRC, the timeout" sim_tests/floppyio/test_floppyio.mjs raspberry_pi_pico2_w
  node_test "floppyio on the PyPortal (SAMD): its rate and CircuitPython's debug line" sim_tests/floppyio/test_floppyio.mjs adafruit_pyportal
  node_test "memorymap on the Pico 2 W (RP2350): RP2's rules (and a CircuitPython bug), SIO on the pins" sim_tests/memorymap/test_memorymap.mjs raspberry_pi_pico2_w
  node_test "memorymap on the Feather RP2040: its table and SIO offsets" sim_tests/memorymap/test_memorymap.mjs adafruit_feather_rp2040_rfm
  node_test "memorymap on the Bluefruit (nRF52840): its rules, GPIO P0 on the pins" sim_tests/memorymap/test_memorymap.mjs circuitplayground_bluefruit
  node_test "usb_video on the Pico 2 W (RP2350): a webcam, frames and colours at the host" sim_tests/usb_video/test_usb_video.mjs raspberry_pi_pico2_w
  node_test "usb_video on the Feather RP2040" sim_tests/usb_video/test_usb_video.mjs adafruit_feather_rp2040_rfm
  node_test "_eve: display-list words against gd2-lib" sim_tests/_eve/test_eve.mjs raspberry_pi_pico2_w
  node_test "select.select: as a full build has it, its wait letting input in (JSPI)" sim_tests/select/test_select.mjs
  node_test "usb_hid on the Pico 2 W: adafruit_hid typing, mouse, consumer control, Caps Lock" sim_tests/usb_hid/test_usb_hid.mjs raspberry_pi_pico2_w
  node_test "usb_hid on the MagTag (ESP32-S2)" sim_tests/usb_hid/test_usb_hid.mjs adafruit_magtag_2.9_grayscale
  node_test "usb_hid on the PyPortal (SAMD51)" sim_tests/usb_hid/test_usb_hid.mjs adafruit_pyportal
  node_test "usb_hid on battery: USB busy" sim_tests/usb_hid/test_usb_hid_battery.mjs
  node_test "usb_midi on the Pico 2 W: adafruit_midi both ways, packets as a board sends them" sim_tests/usb_midi/test_usb_midi.mjs raspberry_pi_pico2_w
  node_test "usb_midi on the MagTag: off by default, boot.py enables it" sim_tests/usb_midi/test_usb_midi_boot.mjs
  node_test "usb_cdc on the Pico 2 W: data both ways, the console one stream" sim_tests/usb_cdc/test_usb_cdc.mjs raspberry_pi_pico2_w
  node_test "usb_cdc on the MagTag (ESP32-S2)" sim_tests/usb_cdc/test_usb_cdc.mjs adafruit_magtag_2.9_grayscale
  node_test "usb_hid on the CPX (SAMD21, the standard variant: usb_device.mk)" sim_tests/usb_hid/test_usb_hid.mjs circuitplayground_express
  node_test "the library installer: what a program needs, installed into /lib, run" sim_tests/libinstall/test_libinstall.mjs
  node_test "frozen content made again when a manifest changes (a CircuitPython bug)" sim_tests/makefile/test_manifest_stamp.mjs
  node_test "an empty generated header made again (an interrupted build)" sim_tests/makefile/test_empty_genhdr.mjs
  node_test "the settings stamp covers the per-object flags" sim_tests/makefile/test_flag_stamp.mjs
  node_test "the maths library as each chip's port links it, bit for bit" sim_tests/libm/test_libm_exact.mjs
  node_test "synthio's pitch as a board computes it (powf, not exp2f)" sim_tests/libm/test_pow2_exact.mjs
  node_test "each board's memory as the real board's (the memory model)" sim_tests/memory/test_memory_model.mjs
  node_test "simulated safe mode: every way in, with its negative controls" sim_tests/safe_mode/test_safe_mode.mjs
  node_test "supervisor.set_next_code_file and reload(), as main.c acts on them" sim_tests/supervisor/test_next_code.mjs
  node_test "each board's CIRCUITPY as the real board's; the larger drive; a kept drive copied" sim_tests/supervisor/test_drive_size.mjs
  node_test "the status LED, as CircuitPython's: each board's, its cycles, the window, the REPL" sim_tests/status_led/test_status_led.mjs
  node_test "microcontroller.cpu.uid as each chip's (length, value, the ESP32-S2's MAC)" sim_tests/microcontroller/test_cpu_uid.mjs
  node_test "a chip reset: the memory at power-on, what the chip keeps" sim_tests/chip_reset/test_chip_reset.mjs
  node_test "a program's output all out before it ends" sim_tests/serial/test_final_burst.mjs
  node_test "the page's twins: every board's device module" sim_tests/custom/test_twin_classes.mjs
  node_test "picodvi: a DVI framebuffer through framebufferio" sim_tests/picodvi/test_picodvi.mjs
  node_test "samd: the PyPortal's clocks (CircuitPython's own clock code)" sim_tests/samd/test_samd.mjs
  node_test "CircuitPython's own synthio, audiofilter, audiotap and hmac tests" sim_tests/upstream/test_synthio_upstream.mjs
  node_test "fidelity gate: every board against its real firmware" sim_tests/fidelity/test_fidelity.mjs
fi
has titano   && suite "PyPortal Titano" sim_tests/run_all.sh build-adafruit_pyportal_titano-browser sim_tests/boards/adafruit_pyportal_titano
has galactic && suite "Galactic Unicorn" sim_tests/run_all.sh build-pimoroni_galactic_unicorn-browser sim_tests/boards/pimoroni_galactic_unicorn
has galactic && node_test "the status bar (programs, boot.py, the raw REPL, safe mode) and the lines around a program, on the console and a screen" sim_tests/supervisor/test_status_bar.mjs
has cosmic   && suite "Cosmic Unicorn" sim_tests/run_all.sh build-pimoroni_cosmic_unicorn-browser sim_tests/boards/pimoroni_cosmic_unicorn
has stellar  && suite "Stellar Unicorn" sim_tests/run_all.sh build-pimoroni_stellar_unicorn-browser sim_tests/boards/pimoroni_stellar_unicorn
has pico2w   && suite "Raspberry Pi Pico 2 W" sim_tests/run_all.sh build-raspberry_pi_pico2_w-browser sim_tests/boards/raspberry_pi_pico2_w
has pico2    && suite "Raspberry Pi Pico 2" sim_tests/run_all.sh build-raspberry_pi_pico2-browser sim_tests/boards/raspberry_pi_pico2
has fruitjam && node_test "Fruit Jam: pins, the DVI display at boot, PSRAM, its parts" sim_tests/boards/adafruit_fruit_jam/test_fruit_jam.mjs
has fruitjam && node_test "Fruit Jam: its TLV320 DAC and what the page hears" sim_tests/boards/adafruit_fruit_jam/test_audio.mjs
has fruitjam && node_test "Fruit Jam: the saves partition, the microSD card (automount at /sd, sdioio)" sim_tests/boards/adafruit_fruit_jam/test_storage.mjs
has fruitjam && node_test "Fruit Jam: its ESP32-C6 (adafruit_esp32spi, _airlift)" sim_tests/boards/adafruit_fruit_jam/test_esp32c6.mjs
has fruitjam && node_test "a server on the AirLift boards (PyPortal, Fruit Jam)" sim_tests/net/test_airlift_server.mjs
has fruitjam && node_test "the web workflow (PyPortal, Fruit Jam, Pico 2 W, MagTag, Galactic Unicorn)" sim_tests/net/test_web_workflow.mjs
has fruitjam && node_test "Fruit Jam: picogame on the DVI framebuffer, picogame3d" sim_tests/boards/adafruit_fruit_jam/test_picogame.mjs
has fruitjam && node_test "Fruit Jam: USB host (keyboard, usb_host_audio, usb_host_bulk)" sim_tests/boards/adafruit_fruit_jam/test_usb_host.mjs
has fruitjam && node_test "Fruit Jam: Adafruit's adafruit_fruitjam library" sim_tests/boards/adafruit_fruit_jam/test_library.mjs
if has feather; then
  node_test "LoRa and RFM69 between boards" sim_tests/lora/test_lora.mjs
  node_test "FeatherWings" sim_tests/featherwings/test_featherwings.mjs
  node_test "a display kept as supervisor.runtime.display, from program to program" sim_tests/featherwings/test_kept_display.mjs
fi
if has cpb; then
  node_test "Circuit Playground Bluefruit" sim_tests/boards/circuitplayground_bluefruit/test_cpb.mjs
  has pyportal && node_test "Bluetooth between boards" sim_tests/ble/test_ble_uart.mjs
fi
if has standard-debug; then
  node_test "debugger (generic)" sim_tests/debugger/test_debugger.mjs
  node_test "debugger: VS Code (DAP)" sim_tests/debugger/test_dap.mjs
fi
has pyportal-debug && BOARD=adafruit_pyportal node_test "debugger (PyPortal)" sim_tests/debugger/test_debugger.mjs build-adafruit_pyportal-debug/circuitpython.wasm
if [ -n "${MCP_TEST:-}" ]; then
  if [ $all = 1 ]; then
    [ $PLAN = 1 ] || (cd mcp && npm install --no-audit --no-fund >/dev/null)
    node_test "MCP server, end to end" mcp/test_mcp.mjs
  else echo "   MCP test skipped: it needs every target"; fi
fi
fi   # (PAGES_ONLY)
if [ -n "${ELECTRON_DIR:-}" ]; then
  if [ $all = 1 ]; then
    [ $PLAN = 1 ] || (cd mcp && npm install --no-audit --no-fund >/dev/null)      # (the page test's MCP check uses mcp/'s SDK)
    page_test "browser test" board_page "$RESULTS/page-screenshots"
    for pt in $PAGES; do [ "$pt" = board_page ] || page_test "page: $pt" "$pt"; done
  else echo "   page tests skipped: they need every target"; fi
fi

if [ $PLAN = 1 ]; then
  log "$([ "$shard_n" = 0 ] && echo "every test" || echo "share $shard_i of $shard_n"): $planned tests, about $planned_s s by $TIMES"
  exit 0
fi
# (Not counted: what the page tests' X server and audio leave, the system's rather than the tests': Xvfb's socket folder
# and its lock while it shuts down, PulseAudio's runtime folder where XDG_RUNTIME_DIR isn't set.)
left=$(comm -13 <(echo "$TMP_BEFORE") <(ls -A "${TMPDIR:-/tmp}" | sort) | grep -vE '^(\.X11-unix|\.X[0-9]+-lock|pulse-[A-Za-z0-9]+|systemd-private-.*)$')   # (systemd-private-: a service the system started, e.g. timedated when Firefox asked the time zone)
if [ -z "$left" ]; then log "the temp directory as the tests found it: nothing left"
else log "the temp directory: $(echo "$left" | wc -l | tr -d ' ') left by the tests: $(echo "$left" | head -8 | tr '\n' ' ')"; status=1; failures+=("the temp directory"); fi
if [ $status = 0 ]; then log "all passed (results: $RESULTS/$key*)"
else log "SOME FAILED: ${failures[*]:-} (each test's output: $RESULTS/$key-*.log)"; fi
exit $status
