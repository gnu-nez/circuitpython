// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// picodvi.Framebuffer for the simulator, as the RP2350's (ports/raspberrypi/common-hal/picodvi/Framebuffer_RP2350.c):
// the same modes, pins and buffer layout; the HSTX's scan-out is the page's DVI monitor, reading the framebuffer.
#pragma once
#include "py/obj.h"
#include "common-hal/microcontroller/Pin.h"
typedef struct {
    mp_obj_base_t base;
    uint32_t *framebuffer;
    size_t framebuffer_len;     // in words
    mp_uint_t width;
    mp_uint_t height;
    mp_uint_t output_width;
    uint16_t pitch;             // words between rows
    uint8_t color_depth;
} picodvi_framebuffer_obj_t;
