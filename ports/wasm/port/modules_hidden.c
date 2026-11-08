// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/modules_hidden.c — modules a simulated board hides, so it has the
// modules its real firmware has (circuitpython.org's list for 10.3.1).  The
// port builds the same modules for every board; a board lists the ones its
// firmware lacks in WASM_HIDDEN_MODULES (mpconfigboard.h), and every board
// build (not the generic one) hides the port's own extras, jsffi and the
// frozen argparse.  A hidden module isn't importable (ImportError, as on the
// board) and isn't in help("modules").

#include <stdbool.h>
#include <string.h>

#include "py/mpconfig.h"

#ifndef WASM_HIDDEN_MODULES
#define WASM_HIDDEN_MODULES ""
#endif

#if WASM_BOARD_BUILD
static const char hidden[] = "jsffi,argparse," WASM_HIDDEN_MODULES;
#else
static const char hidden[] = WASM_HIDDEN_MODULES;
#endif

bool wasm_module_hidden(const char *name, size_t len) {
    const char *p = hidden;
    while (*p) {
        const char *comma = strchr(p, ',');
        size_t n = comma ? (size_t)(comma - p) : strlen(p);
        if (n == len && n && memcmp(p, name, n) == 0) {
            return true;
        }
        p += n + (comma ? 1 : 0);
    }
    return false;
}
