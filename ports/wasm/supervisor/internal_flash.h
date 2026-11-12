// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// The port's "internal flash" (WASM_FAT_DRIVE=1): a RAM image in linear memory (port/ram_flash.c),
// which CircuitPython's own supervisor/shared/flash.c and filesystem.c put CIRCUITPY on.
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "py/mpconfig.h"
