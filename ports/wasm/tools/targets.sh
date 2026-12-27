#!/bin/sh
# SPDX-License-Identifier: MIT
# The simulator's build targets: each one's make arguments and the build folder they make, the folder the page
# (board.html), the MCP server and the tests look in.  One table for CI (.github/workflows/wasm-port.yml),
# tools/fetch_submodules.sh and tools/run_tests.sh.
#   tools/targets.sh                  the targets' names
#   tools/targets.sh args magtag      its make arguments:  make $(tools/targets.sh args magtag)
#   tools/targets.sh dir magtag       its build folder
ALL="standard browser magtag cpx pyportal titano galactic cosmic stellar feather cpb pico2w pico2 fruitjam standard-debug pyportal-debug"

args_of() {
  case $1 in
    standard)       echo "VARIANT=standard BUILD=build-standard-sdk34" ;;
    browser)        echo "VARIANT=browser BUILD=build-browser-sdk34" ;;
    magtag)         echo "VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale" ;;
    cpx)            echo "VARIANT=standard BOARD=circuitplayground_express" ;;
    pyportal)       echo "VARIANT=browser BOARD=adafruit_pyportal" ;;
    titano)         echo "VARIANT=browser BOARD=adafruit_pyportal_titano" ;;
    galactic)       echo "VARIANT=browser BOARD=pimoroni_galactic_unicorn" ;;
    cosmic)         echo "VARIANT=browser BOARD=pimoroni_cosmic_unicorn" ;;
    stellar)        echo "VARIANT=browser BOARD=pimoroni_stellar_unicorn" ;;
    pico2w)         echo "VARIANT=browser BOARD=raspberry_pi_pico2_w" ;;
    pico2)          echo "VARIANT=browser BOARD=raspberry_pi_pico2" ;;
    fruitjam)       echo "VARIANT=browser BOARD=adafruit_fruit_jam" ;;
    feather)        echo "VARIANT=browser BOARD=adafruit_feather_rp2040_rfm" ;;
    cpb)            echo "VARIANT=browser BOARD=circuitplayground_bluefruit" ;;
    standard-debug) echo "VARIANT=standard DEBUGGER=1 BUILD=build-standard-debug" ;;
    pyportal-debug) echo "VARIANT=browser BOARD=adafruit_pyportal DEBUGGER=1 BUILD=build-adafruit_pyportal-debug" ;;
    *) echo "unknown target: $1 (targets: $ALL)" >&2; return 2 ;;
  esac
}

# The build folder: BUILD=... where given, else the Makefile's build-<board>-<variant>.
dir_of() {
  a=$(args_of "$1") || return 2
  case $a in
    *BUILD=*) echo "${a##*BUILD=}" ;;
    *) b=${a##*BOARD=}; b=${b%% *}; v=${a#VARIANT=}; v=${v%% *}; echo "build-$b-$v" ;;
  esac
}

case ${1:-} in
  "") echo "$ALL" ;;
  args) args_of "${2:?a target}" ;;
  dir) dir_of "${2:?a target}" ;;
  *) echo "usage: tools/targets.sh [args|dir TARGET]" >&2; exit 2 ;;
esac
