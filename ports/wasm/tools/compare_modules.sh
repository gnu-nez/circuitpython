#!/bin/bash
# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# A simulated board's modules against the real firmware's: CircuitPython's own make files print every
# CIRCUITPY_* setting fully expanded for the real board (nothing is compiled), and the simulated build's
# registered modules come from its genhdr/moduledefs.h.  Lists the settings on for the real board with
# no module registered here, and the modules registered here that the real board hasn't.  Read the
# first list with care: some are features rather than modules (busio_i2c, full_build, ...), and some
# the simulator provides as frozen Python (wifi, socketpool, ...) or under another name (__future__).
#
#   tools/compare_modules.sh raspberry_pi_pico2_w raspberrypi build-raspberry_pi_pico2_w-browser
#   (the real board's name, its CircuitPython port, the simulated build's folder; from ports/wasm)
set -e
BOARD=${1:?the real board, e.g. raspberry_pi_pico2_w}; PORT=${2:?its CircuitPython port, e.g. raspberrypi}; BUILD=${3:?the simulated build folder}
HERE=$(cd "$(dirname "$0")/.." && pwd)
[ -f "$HERE/$BUILD/genhdr/moduledefs.h" ] || { echo "no $BUILD/genhdr/moduledefs.h: build it first" >&2; exit 1; }
PRINT=$(mktemp); REAL=$(mktemp); SIM=$(mktemp); trap 'rm -f $PRINT $REAL $SIM' EXIT
printf 'print-circuitpy:\n\t@$(foreach v,$(sort $(filter CIRCUITPY_%%,$(.VARIABLES))),echo "$(v)=$($(v))";)\n' > $PRINT
(cd "$HERE/../$PORT" && make -f Makefile -f $PRINT BOARD=$BOARD print-circuitpy 2>/dev/null) \
    | grep -E '^CIRCUITPY_[A-Z0-9_]+=1$' | sed 's/=1$//; s/^CIRCUITPY_//' | tr 'A-Z' 'a-z' | sort -u > $REAL
grep -o 'MP_QSTR_[A-Za-z0-9_]*)' "$HERE/$BUILD/genhdr/moduledefs.h" | sed 's/MP_QSTR_//; s/)//' | sort -u > $SIM
# (CircuitPython's settings whose module has another name: the setting's name, as the real list has it.)
sed -i 's/^adafruit_bus_device$/busdevice/; s/^_pixelmap$/pixelmap/; s/^adafruit_pixelbuf$/pixelbuf/; s/^__future__$/future/; s/^usb$/pyusb/' $SIM
echo "== on for the real $BOARD ($(wc -l < $REAL) settings), no module registered in $BUILD ($(wc -l < $SIM) modules):"
while read -r m; do grep -qx "$m" $SIM || grep -qx "_$m" $SIM || printf '%s ' "$m"; done < $REAL; echo
echo "== registered in $BUILD, not on for the real board:"
# (a module named as its setting, _eve for CIRCUITPY__EVE, or with one underscore more, _bleio for CIRCUITPY_BLEIO:
# both forms, as the missing check above tries)
while read -r m; do n=${m#_}; grep -qx "$m" $REAL || grep -qx "$n" $REAL || printf '%s ' "$m"; done < $SIM; echo
