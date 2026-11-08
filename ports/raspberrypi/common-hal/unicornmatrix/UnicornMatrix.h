// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/rp2pio/StateMachine.h"

// The state machine that streams the bitstream (rp2pio's, so its DMA loop and
// pin handling are CircuitPython's own).
typedef struct {
    rp2pio_statemachine_obj_t state_machine;
} unicornmatrix_port_t;
