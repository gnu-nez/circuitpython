// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
// SPDX-FileCopyrightText: Copyright (c) 2022 Pimoroni Ltd (the PIO program, bitstream layout and gamma table)
//
// SPDX-License-Identifier: MIT

#pragma once

#include "py/obj.h"
#include "common-hal/microcontroller/Pin.h"
#include "common-hal/unicornmatrix/UnicornMatrix.h"   // unicornmatrix_port_t: how this port streams the bitstream
#include "shared-module/displayio/lifetime.h"

typedef struct {
    mp_obj_base_t base;
    displayio_bus_lifetime_t bus_lifetime;    // (CircuitPython 11's display lifetime: a framebuffer can outlive the VM)
    const mcu_pin_obj_t *column_clock;     // side-set pin
    const mcu_pin_obj_t *column_data;      // set pins: DATA, LATCH, BLANK (consecutive)
    const mcu_pin_obj_t *row_bit_0;        // out pins: 4 row-select bits (consecutive)
    uint16_t width, height;
    uint8_t rows;                          // rows in the bitstream
    uint8_t row_pixels;                    // pixels per bitstream row
    uint8_t frame_bytes;                   // bytes per BCD frame
    uint8_t driver_chips;
    bool folded;                           // the Cosmic: 32x32 as 16 rows of 64
    bool paused;
    uint8_t brightness;                    // 0..255
    uint32_t *framebuffer;                 // width * height x 32-bit 0x00RRGGBB, for displayio (port heap: no VM pointers)
    mp_buffer_info_t bufinfo;
    uint8_t *bits;
    size_t bits_len;
    unicornmatrix_port_t port;
} unicornmatrix_unicornmatrix_obj_t;

// The PIO program (24 instructions) for this matrix's padding.
const uint16_t *unicornmatrix_program(unicornmatrix_unicornmatrix_obj_t *self, size_t *len);

// Each port: set the driver chips up and start streaming self->bits in a
// loop (32-bit transfers); stop and release the pins.
void common_hal_unicornmatrix_unicornmatrix_start(unicornmatrix_unicornmatrix_obj_t *self);
void common_hal_unicornmatrix_unicornmatrix_stop(unicornmatrix_unicornmatrix_obj_t *self);
