#!/bin/bash
# Run the MagTag tests on all three panels board.c supports:
#   SSD1680 FPC-7519 rev.b (2025 edition, User ID 0x44), SSD1680 (User ID 0x00),
#   and IL0373 (the original MagTag).
#   sim_tests/boards/adafruit_magtag_2.9_grayscale/run_all_panels.sh [build-dir]
cd "$(dirname "$0")/../../.."
BUILD=${1:-build-adafruit_magtag_2.9_grayscale-browser}
D=sim_tests/boards/adafruit_magtag_2.9_grayscale
status=0
run() { printf '%-28s ' "$1"; shift; env "$@" sim_tests/run_all.sh "$BUILD" "$D" | tail -n 1; [ "${PIPESTATUS[0]}" = 0 ] || status=1; }
run "SSD1680 (User ID 0x44)" SIM_MAGTAG_PANEL=ssd1680
run "SSD1680 (User ID 0x00)" SIM_MAGTAG_PANEL=ssd1680 SIM_MAGTAG_USERID=00 SIM_EXPECTED=$D/expected-ssd1680-00.txt
run "IL0373 (original MagTag)" SIM_MAGTAG_PANEL=il0373 SIM_EXPECTED=$D/expected-il0373.txt
exit $status
