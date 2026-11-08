// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
// SPDX-FileCopyrightText: Copyright (c) 2022 Pimoroni Ltd (the PIO program, bitstream layout and gamma table)
//
// SPDX-License-Identifier: MIT

#include "py/obj.h"
#include "py/runtime.h"
#include "shared-bindings/unicornmatrix/UnicornMatrix.h"

//| """Pimoroni's Unicorn LED matrices as a displayio framebuffer
//|
//| The `unicornmatrix` module drives the RGB LED matrix of Pimoroni's Galactic
//| (53x11), Cosmic (32x32) and Stellar (16x16) Unicorns, with Pimoroni's PIO
//| program and 14-bit gamma-corrected brightness, as a framebuffer for
//| `framebufferio.FramebufferDisplay`::
//|
//|   import board, framebufferio, unicornmatrix, terminalio
//|   from adafruit_display_text import label
//|   matrix = unicornmatrix.UnicornMatrix(53, 11, column_clock=board.COLUMN_CLOCK,
//|                                        column_data=board.COLUMN_DATA, row_bit_0=board.ROW_BIT_0)
//|   display = framebufferio.FramebufferDisplay(matrix)
//|   display.root_group = label.Label(terminalio.FONT, text="Hello", color=0x00FF00, y=4)
//| """

static const mp_rom_map_elem_t unicornmatrix_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_unicornmatrix) },
    { MP_ROM_QSTR(MP_QSTR_UnicornMatrix), MP_ROM_PTR(&unicornmatrix_unicornmatrix_type) },
};
static MP_DEFINE_CONST_DICT(unicornmatrix_module_globals, unicornmatrix_module_globals_table);

const mp_obj_module_t unicornmatrix_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&unicornmatrix_module_globals,
};

MP_REGISTER_MODULE(MP_QSTR_unicornmatrix, unicornmatrix_module);
