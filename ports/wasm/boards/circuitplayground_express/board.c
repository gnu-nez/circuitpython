// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// Adafruit Circuit Playground Express, simulated.  The real board.c
// (ports/atmel-samd/boards/circuitplayground_express/board.c) checks for
// both buttons held at power-on (safe mode) and turns the NeoPixels off on
// reset; neither applies here yet.  Everything else on the board is a JS
// device model (js/boards/circuitplayground_express.mjs).

#include "supervisor/board.h"

void board_init(void) {
}
