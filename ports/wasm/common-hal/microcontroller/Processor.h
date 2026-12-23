// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/microcontroller/Processor.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT

// WASM port — no real processor, minimal stub for circuitpy_mpconfig.h
#pragma once

#include "py/obj.h"

#include WASM_CHIP_H
// The chip's own length (chips/<chip>/chip.h): 16 SAMD, 8 RP2 and nRF, 6 an ESP32-S2.
#define COMMON_HAL_MCU_PROCESSOR_UID_LENGTH CHIP_UID_LENGTH

typedef struct {
    mp_obj_base_t base;
} mcu_processor_obj_t;
