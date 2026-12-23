// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// picodvi.Framebuffer for the simulator, as the RP2350's (ports/raspberrypi/common-hal/picodvi/Framebuffer_RP2350.c):
// the same modes, pins and buffer layout; the HSTX's scan-out is the page's DVI monitor, reading the framebuffer.
#pragma once
#include "py/obj.h"
#include "common-hal/microcontroller/Pin.h"
#include "shared-module/displayio/lifetime.h"
typedef struct {
    mp_obj_base_t base;
    displayio_bus_lifetime_t bus_lifetime;
    // The picodvi.AudioOut using this framebuffer, or MP_OBJ_NULL. It lives
    // as long as the framebuffer.
    mp_obj_t audioout;
    uint32_t *framebuffer;
    size_t framebuffer_len;     // in words
    mp_uint_t width;
    mp_uint_t height;
    mp_uint_t output_width;
    uint16_t pitch;             // words between rows
    uint8_t color_depth;
} picodvi_framebuffer_obj_t;

// The framebuffer the HSTX is driving, or NULL.
extern picodvi_framebuffer_obj_t *active_picodvi;

#if CIRCUITPY_PICODVI_AUDIOOUT
// The framebuffer's VM references (11's display lifetime: a native object's heap pointers live in a block the VM owns).
typedef struct {
    mp_obj_t audioout;
    mp_obj_t sample;
} picodvi_framebuffer_gc_heap_pointers_t;

picodvi_framebuffer_gc_heap_pointers_t *picodvi_framebuffer_on_vm_start(picodvi_framebuffer_obj_t *self);
void picodvi_framebuffer_set_audioout(picodvi_framebuffer_obj_t *self, mp_obj_t audioout);
void picodvi_framebuffer_set_audioout_sample(picodvi_framebuffer_obj_t *self, mp_obj_t sample);
#endif
