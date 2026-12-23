// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
// SPDX-FileCopyrightText: Copyright (c) 2022 Pimoroni Ltd (the PIO program, bitstream layout and gamma table)
//
// SPDX-License-Identifier: MIT

#pragma once

#include "shared-module/unicornmatrix/UnicornMatrix.h"

extern const mp_obj_type_t unicornmatrix_unicornmatrix_type;

void common_hal_unicornmatrix_unicornmatrix_construct(unicornmatrix_unicornmatrix_obj_t *self,
    int width, int height, const mcu_pin_obj_t *column_clock, const mcu_pin_obj_t *column_data,
    const mcu_pin_obj_t *row_bit_0, mp_float_t brightness);
void common_hal_unicornmatrix_unicornmatrix_deinit(unicornmatrix_unicornmatrix_obj_t *self);
bool common_hal_unicornmatrix_unicornmatrix_deinited(unicornmatrix_unicornmatrix_obj_t *self);
void common_hal_unicornmatrix_unicornmatrix_refresh(unicornmatrix_unicornmatrix_obj_t *self);
void common_hal_unicornmatrix_unicornmatrix_set_brightness(unicornmatrix_unicornmatrix_obj_t *self, mp_float_t brightness);
mp_float_t common_hal_unicornmatrix_unicornmatrix_get_brightness(unicornmatrix_unicornmatrix_obj_t *self);
