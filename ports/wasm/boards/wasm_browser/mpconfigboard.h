// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The generic builds (no hardware board: the port's test target, BOARD=wasm_browser), which run CircuitPython's own tests
// against their own expected outputs, made with CircuitPython's Unix build (ports/unix, its standard and coverage
// variants at MicroPython's extra features or everything): what those tests need from that build, where the hardware
// boards (each its real configuration, the fidelity gate) have less.  math's special functions (log10, acosh, ... dist,
// erf, gamma: CircuitPython's shared-bindings/math gates them on this), which tests/circuitpython's synthio tests use.
// (A full desktop board, mirroring ports/unix's configuration with its own gate reference: FUTURE-WORK.)
#pragma once
#define MICROPY_PY_MATH_SPECIAL_FUNCTIONS           (1)
