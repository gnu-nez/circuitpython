#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The Learning Guide surveys (survey.mjs) for each surveyed board, in a tree whose builds are current: the MagTag's
# guides on both of its panels, and each other board's projects (its *_projects.txt).  From ports/wasm:
#   GUIDES=DIR CPWASM_BUNDLE_LIB=LIBDIR sim_tests/survey/survey_boards.sh OUTDIR [magtag pyportal titano cpx cpb feather pico2w pico2]
# GUIDES: the guides, as sim_tests/survey/fetch_guides.sh fetches them; CPWASM_BUNDLE_LIB: the lib/ folder of an
# Adafruit CircuitPython bundle (tools/run_tests.sh downloads the one the tests use into build-tools/).
# NET=standins: the network on, answered by the stand-ins.  Each board's report: OUTDIR/<board>/report.md.
set -euo pipefail
cd "$(dirname "$0")/../.."
G=${GUIDES:?the Learning Guides (sim_tests/survey/fetch_guides.sh DIR)}
L=${CPWASM_BUNDLE_LIB:?the lib folder of an Adafruit bundle}
OUT=${1:?usage: sim_tests/survey/survey_boards.sh OUTDIR [boards]}; shift
BOARDS=${*:-magtag pyportal titano cpx cpb feather pico2w pico2}
S=sim_tests/survey
survey() { node $S/survey.mjs --guides "$G" --bundle "$L" ${NET:+--net "$NET"} "$@"; }
for b in $BOARDS; do
  case $b in
    magtag) for panel in ssd1680 il0373; do survey --out "$OUT/magtag-$panel" --only MagTag --panel $panel; done ;;
    pyportal) survey --out "$OUT/pyportal" --board adafruit_pyportal --list $S/pyportal_projects.txt ;;
    titano) survey --out "$OUT/titano" --board adafruit_pyportal_titano --list $S/pyportal_titano_projects.txt ;;
    cpx) survey --out "$OUT/cpx" --board circuitplayground_express --list $S/cpx_projects.txt ;;
    cpb) survey --out "$OUT/cpb" --board circuitplayground_bluefruit --list $S/circuitplayground_bluefruit_projects.txt ;;
    feather) survey --out "$OUT/feather" --board adafruit_feather_rp2040_rfm --list $S/feather_rp2040_rfm_projects.txt ;;
    pico2w) survey --out "$OUT/pico2w" --board raspberry_pi_pico2_w --list $S/pico2w_projects.txt ;;
    pico2) survey --out "$OUT/pico2" --board raspberry_pi_pico2 --list $S/pico2_projects.txt ;;
    *) echo "unknown board: $b (magtag pyportal titano cpx cpb feather pico2w pico2)" >&2; exit 2 ;;
  esac
done
