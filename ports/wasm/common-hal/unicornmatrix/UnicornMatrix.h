// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
//
// SPDX-License-Identifier: MIT

#pragma once

#include <stdint.h>

// The simulator: the bitstream goes to the host's matrix model (hw.pio).
typedef struct {
    uint32_t sm;            // the host's id for this "state machine"
} unicornmatrix_port_t;
