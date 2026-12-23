// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
// SPDX-FileCopyrightText: Copyright (c) 2022 Pimoroni Ltd (the PIO program, bitstream layout and gamma table)
//
// SPDX-License-Identifier: MIT

// The core of unicornmatrix: Pimoroni's Galactic (53x11), Cosmic (32x32) and
// Stellar (16x16) Unicorn matrices as a displayio framebuffer.
//
// displayio renders into a 32-bit RGB framebuffer; refresh() turns it into
// the bitstream Pimoroni's PIO program streams to the column shift registers
// and row selects: per row and per BCD frame (14 frames, frame n lit for 2^n
// ticks), the row's pixel count - 1, the row select, one byte per pixel
// (xxxxxrgb: blue bit 0, green 1, red 2), padding to 32 bits, and the
// frame's ticks in the last 4 bytes.  Colours go through Pimoroni's 14-bit
// gamma table.  The port streams the bitstream (common-hal).

#include <string.h>

#include "py/objarray.h"
#include "py/runtime.h"
#include "shared-bindings/unicornmatrix/UnicornMatrix.h"
#include "supervisor/port_heap.h"
#include "supervisor/port_heap.h"

#define FRAMES (14)

// Pimoroni's galactic_unicorn.pio, assembled, but for its second instruction:
// Pimoroni's "out pins, 8" writes the row byte to the 4 row-select pins (the
// hardware takes the low 4 bits), and CircuitPython's rp2pio refuses an OUT of
// more bits than out_pin_count ("program[1] shifts out more bits than pin
// count", on a real Galactic Unicorn).  Here "out pins, 4" then "out null, 4":
// the same 8 bits taken, the same bitstream, one instruction more (so the
// jumps' targets after it are one more, and the wrap is 24).  The Cosmic and
// Stellar's is the same but for instruction 19: out null, 16 (their padding)
// instead of 8.
#define PROGRAM_LEN (25)
static const uint16_t program_galactic[PROGRAM_LEN] = {
    0x6048, 0x6004, 0x6064, 0x7121, 0xE004, 0x0027, 0xE005, 0xBA42,
    0x7121, 0xE004, 0x002C, 0xE005, 0xBA42, 0x7121, 0xE004, 0x0031,
    0xE005, 0x7A65, 0x0083, 0x6068, 0xE506, 0xE000, 0x6040, 0x0097,
    0xE004,
};
static const uint16_t program_16[PROGRAM_LEN] = {
    0x6048, 0x6004, 0x6064, 0x7121, 0xE004, 0x0027, 0xE005, 0xBA42,
    0x7121, 0xE004, 0x002C, 0xE005, 0xBA42, 0x7121, 0xE004, 0x0031,
    0xE005, 0x7A65, 0x0083, 0x6070, 0xE506, 0xE000, 0x6040, 0x0097,
    0xE004,
};

// Pimoroni's GAMMA_14BIT (pimoroni-pico/common/pimoroni_common.hpp): (n / 255) ^ 2.2 * 16383.
static const uint16_t gamma_14bit[256] = {
    0, 0, 0, 1, 2, 3, 4, 6, 8, 10, 13, 16,
    20, 23, 28, 32, 37, 42, 48, 54, 61, 67, 75, 82,
    90, 99, 108, 117, 127, 137, 148, 159, 170, 182, 195, 207,
    221, 234, 249, 263, 278, 294, 310, 326, 343, 361, 379, 397,
    416, 435, 455, 475, 496, 517, 539, 561, 583, 607, 630, 654,
    679, 704, 730, 756, 783, 810, 838, 866, 894, 924, 953, 983,
    1014, 1045, 1077, 1110, 1142, 1176, 1210, 1244, 1279, 1314, 1350, 1387,
    1424, 1461, 1499, 1538, 1577, 1617, 1657, 1698, 1739, 1781, 1823, 1866,
    1910, 1954, 1998, 2044, 2089, 2136, 2182, 2230, 2278, 2326, 2375, 2425,
    2475, 2525, 2577, 2629, 2681, 2734, 2787, 2841, 2896, 2951, 3007, 3063,
    3120, 3178, 3236, 3295, 3354, 3414, 3474, 3535, 3596, 3658, 3721, 3784,
    3848, 3913, 3978, 4043, 4110, 4176, 4244, 4312, 4380, 4449, 4519, 4589,
    4660, 4732, 4804, 4876, 4950, 5024, 5098, 5173, 5249, 5325, 5402, 5479,
    5557, 5636, 5715, 5795, 5876, 5957, 6039, 6121, 6204, 6287, 6372, 6456,
    6542, 6628, 6714, 6801, 6889, 6978, 7067, 7156, 7247, 7337, 7429, 7521,
    7614, 7707, 7801, 7896, 7991, 8087, 8183, 8281, 8378, 8477, 8576, 8675,
    8775, 8876, 8978, 9080, 9183, 9286, 9390, 9495, 9600, 9706, 9812, 9920,
    10027, 10136, 10245, 10355, 10465, 10576, 10688, 10800, 10913, 11027, 11141, 11256,
    11371, 11487, 11604, 11721, 11840, 11958, 12078, 12198, 12318, 12440, 12562, 12684,
    12807, 12931, 13056, 13181, 13307, 13433, 13561, 13688, 13817, 13946, 14076, 14206,
    14337, 14469, 14602, 14735, 14868, 15003, 15138, 15273, 15410, 15547, 15685, 15823,
    15962, 16102, 16242, 16383,
};

const uint16_t *unicornmatrix_program(unicornmatrix_unicornmatrix_obj_t *self, size_t *len) {
    *len = PROGRAM_LEN;
    return self->frame_bytes == 60 ? program_galactic : program_16;
}

void common_hal_unicornmatrix_unicornmatrix_construct(unicornmatrix_unicornmatrix_obj_t *self,
    int width, int height, const mcu_pin_obj_t *column_clock, const mcu_pin_obj_t *column_data,
    const mcu_pin_obj_t *row_bit_0, mp_float_t brightness) {
    if (width == 53 && height == 11) {             // Galactic
        self->rows = 11; self->row_pixels = 53; self->frame_bytes = 60; self->driver_chips = 10; self->folded = false;
    } else if (width == 32 && height == 32) {      // Cosmic
        self->rows = 16; self->row_pixels = 64; self->frame_bytes = 72; self->driver_chips = 12; self->folded = true;
    } else if (width == 16 && height == 16) {      // Stellar
        self->rows = 16; self->row_pixels = 16; self->frame_bytes = 24; self->driver_chips = 12; self->folded = false;
    } else {
        mp_raise_ValueError(MP_ERROR_TEXT("Invalid dimensions"));
    }
    self->width = width;
    self->height = height;
    self->column_clock = column_clock;
    self->column_data = column_data;
    self->row_bit_0 = row_bit_0;
    self->paused = false;
    common_hal_unicornmatrix_unicornmatrix_set_brightness(self, brightness);

    // Both buffers from the port heap, as rgbmatrix's (Protomatter's) are: no pointers into the VM's heap, so a
    // display kept as supervisor.runtime.display outlives the VM with them (CircuitPython 11); the bitstream where a
    // board's DMA can read it.
    size_t fb_len = (size_t)width * height * 4;
    size_t row_bytes = FRAMES * self->frame_bytes;
    self->bits_len = self->rows * row_bytes;
    self->framebuffer = port_malloc_zero(fb_len, false);
    if (self->framebuffer == NULL) {
        m_malloc_fail(fb_len);
    }
    uint8_t *bits = port_malloc_zero(self->bits_len, true);
    if (bits == NULL) {
        port_free(self->framebuffer);
        self->framebuffer = NULL;
        m_malloc_fail(self->bits_len);
    }
    self->bufinfo.buf = self->framebuffer;
    self->bufinfo.len = fb_len;
    self->bufinfo.typecode = 'I' | MP_OBJ_ARRAY_TYPECODE_FLAG_RW;
    self->bits = bits;
    for (int row = 0; row < self->rows; row++) {
        for (int frame = 0; frame < FRAMES; frame++) {
            uint8_t *p = self->bits + row * row_bytes + frame * self->frame_bytes;
            p[0] = self->row_pixels - 1;
            p[1] = row;
            uint32_t ticks = 1u << frame;
            uint8_t *t = p + self->frame_bytes - 4;
            t[0] = ticks; t[1] = ticks >> 8; t[2] = ticks >> 16; t[3] = ticks >> 24;
        }
    }
    common_hal_unicornmatrix_unicornmatrix_start(self);
}

void common_hal_unicornmatrix_unicornmatrix_deinit(unicornmatrix_unicornmatrix_obj_t *self) {
    if (self->bits == NULL) {
        return;
    }
    common_hal_unicornmatrix_unicornmatrix_stop(self);
    port_free(self->bits);
    self->bits = NULL;
    port_free(self->framebuffer);
    self->framebuffer = NULL;
    self->bufinfo.buf = NULL;
    self->bufinfo.len = 0;
}

bool common_hal_unicornmatrix_unicornmatrix_deinited(unicornmatrix_unicornmatrix_obj_t *self) {
    return self->bits == NULL;
}

void common_hal_unicornmatrix_unicornmatrix_set_brightness(unicornmatrix_unicornmatrix_obj_t *self, mp_float_t brightness) {
    if (brightness < 0) {
        brightness = 0;
    }
    if (brightness > 1) {
        brightness = 1;
    }
    self->brightness = (uint8_t)(brightness * 255 + (mp_float_t)0.5);
}

mp_float_t common_hal_unicornmatrix_unicornmatrix_get_brightness(unicornmatrix_unicornmatrix_obj_t *self) {
    return self->brightness / (mp_float_t)255;
}

// The framebuffer into the bitstream: every pixel, every frame (583 x 14 bytes
// on the Galactic: a fraction of a millisecond).  Pimoroni's drivers mirror x
// and y, and the Cosmic's top half is the right half of each row.
void common_hal_unicornmatrix_unicornmatrix_refresh(unicornmatrix_unicornmatrix_obj_t *self) {
    if (self->bits == NULL) {
        return;
    }
    const uint32_t *fb = self->bufinfo.buf;
    size_t row_bytes = FRAMES * self->frame_bytes;
    uint32_t k = self->paused ? 0 : self->brightness;
    for (int y = 0; y < self->height; y++) {
        for (int x = 0; x < self->width; x++) {
            uint32_t c = fb[y * self->width + x];
            uint16_t r = gamma_14bit[(((c >> 16) & 0xFF) * k) >> 8];
            uint16_t g = gamma_14bit[(((c >> 8) & 0xFF) * k) >> 8];
            uint16_t b = gamma_14bit[((c & 0xFF) * k) >> 8];
            int mx = self->width - 1 - x, my = self->height - 1 - y, row, i;
            if (self->folded) {
                if (my < 16) {
                    row = my; i = mx + 32;
                } else {
                    row = my - 16; i = mx;
                }
            } else {
                row = my; i = mx;
            }
            uint8_t *p = self->bits + row * row_bytes + 2 + i;
            for (int frame = 0; frame < FRAMES; frame++) {
                *p = (b & 1) | ((g & 1) << 1) | ((r & 1) << 2);
                r >>= 1; g >>= 1; b >>= 1;
                p += self->frame_bytes;
            }
        }
    }
}
