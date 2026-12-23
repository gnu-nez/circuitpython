// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// picodvi.Framebuffer, as the RP2350's (ports/raspberrypi/common-hal/picodvi/Framebuffer_RP2350.c): its modes (the
// preflight), its pins (the HSTX's, GPIO12-19, each once), its pitch (rows padded to words), its buffer on the port
// heap, its errors.  The HSTX's continuous scan-out is the page's DVI monitor, reading the framebuffer (the host is
// told where it is, hw_picodvi_open); refresh and vblank are on the simulated clock.
#include <string.h>
#include "py/gc.h"
#include "py/runtime.h"
#include "py/mphal.h"
#include "bindings/picodvi/Framebuffer.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "shared-module/displayio/proxy.h"
#include "supervisor/port.h"
#include "supervisor/port_heap.h"
#include "port/hw_imports.h"

picodvi_framebuffer_obj_t *active_picodvi = NULL;

#if CIRCUITPY_PICODVI_AUDIOOUT
#include "common-hal/picodvi/AudioOut.h"

picodvi_framebuffer_gc_heap_pointers_t *picodvi_framebuffer_on_vm_start(picodvi_framebuffer_obj_t *self) {
    picodvi_framebuffer_gc_heap_pointers_t *vm = m_new_obj(picodvi_framebuffer_gc_heap_pointers_t);
    vm->audioout = self->audioout;
    vm->sample = self->audioout == MP_OBJ_NULL ? MP_OBJ_NULL :
        ((picodvi_audioout_obj_t *)MP_OBJ_TO_PTR(self->audioout))->sample;
    return vm;
}

void picodvi_framebuffer_set_audioout(picodvi_framebuffer_obj_t *self, mp_obj_t audioout) {
    self->audioout = audioout;
    #if CIRCUITPY_PERSIST_USER_DISPLAY
    picodvi_framebuffer_gc_heap_pointers_t *vm = displayio_proxy_gc_heap_pointers(MP_OBJ_FROM_PTR(self));
    if (vm != NULL) {
        vm->audioout = audioout;
        vm->sample = MP_OBJ_NULL;
    }
    #endif
}

void picodvi_framebuffer_set_audioout_sample(picodvi_framebuffer_obj_t *self, mp_obj_t sample) {
    #if CIRCUITPY_PERSIST_USER_DISPLAY
    picodvi_framebuffer_gc_heap_pointers_t *vm = displayio_proxy_gc_heap_pointers(MP_OBJ_FROM_PTR(self));
    if (vm != NULL) {
        vm->sample = sample;
    }
    #else
    (void)self;
    (void)sample;
    #endif
}
#else
static inline void picodvi_audioout_framebuffer_deinit(picodvi_framebuffer_obj_t *self) {
    (void)self;
}
#endif

bool common_hal_picodvi_framebuffer_preflight(mp_uint_t width, mp_uint_t height, mp_uint_t color_depth) {
    // (The RP2350's: full resolution for sub-byte and 8-bit colour, pixel-doubled modes for 8, 16 and 32 bits.)
    bool full_resolution = color_depth == 1 || color_depth == 2 || color_depth == 4 || color_depth == 8;
    bool doubled = color_depth == 8 || color_depth == 16 || color_depth == 32;
    if (width == 640 && height == 480) {
        return full_resolution;
    }
    if (width == 320 && height == 240) {
        return doubled;
    }
    if (width == 160 && height == 120) {
        return doubled;
    }
    if (width == 720 && height == 400) {
        return full_resolution;
    }
    if (width == 360 && height == 200) {
        return doubled;
    }
    if (width == 180 && height == 100) {
        return doubled;
    }
    return false;
}

void common_hal_picodvi_framebuffer_construct(picodvi_framebuffer_obj_t *self,
    mp_uint_t width, mp_uint_t height,
    const mcu_pin_obj_t *clk_dp, const mcu_pin_obj_t *clk_dn,
    const mcu_pin_obj_t *red_dp, const mcu_pin_obj_t *red_dn,
    const mcu_pin_obj_t *green_dp, const mcu_pin_obj_t *green_dn,
    const mcu_pin_obj_t *blue_dp, const mcu_pin_obj_t *blue_dn,
    mp_uint_t color_depth) {
    self->audioout = MP_OBJ_NULL;
    if (active_picodvi != NULL) {
        mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("%q in use"), MP_QSTR_picodvi);
    }
    if (!common_hal_picodvi_framebuffer_preflight(width, height, color_depth)) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("Invalid %q and %q"), MP_QSTR_width, MP_QSTR_height);
    }
    self->output_width = (width % 160 == 0) ? 640 : 720;
    // The HSTX's pins: GPIO12-19, each used once (the RP2350's check and errors).
    int8_t pins[8] = { clk_dp->number, clk_dn->number, red_dp->number, red_dn->number,
                       green_dp->number, green_dn->number, blue_dp->number, blue_dn->number };
    qstr pin_names[8] = { MP_QSTR_clk_dp, MP_QSTR_clk_dn, MP_QSTR_red_dp, MP_QSTR_red_dn,
                          MP_QSTR_green_dp, MP_QSTR_green_dn, MP_QSTR_blue_dp, MP_QSTR_blue_dn };
    uint32_t all_allocated = 0;
    for (size_t i = 0; i < 8; i++) {
        if (!(12 <= pins[i] && pins[i] <= 19)) {
            raise_ValueError_invalid_pin_name(pin_names[i]);
        }
        uint32_t mask = 1u << (pins[i] - 12);
        if ((all_allocated & mask) != 0) {
            raise_ValueError_invalid_pin_name(pin_names[i]);
        }
        all_allocated |= mask;
    }
    self->width = width;
    self->height = height;
    self->color_depth = color_depth;
    // Rows padded to whole words, as the RP2350's DMA reads them.
    size_t pitch_bytes = (self->width * color_depth) / 8;
    self->pitch = (pitch_bytes + sizeof(uint32_t) - 1) / sizeof(uint32_t);
    self->framebuffer_len = (size_t)self->pitch * self->height;
    self->framebuffer = (uint32_t *)port_malloc(self->framebuffer_len * sizeof(uint32_t), true);
    if (self->framebuffer == NULL) {
        self->framebuffer_len = 0;
        m_malloc_fail(self->pitch * self->height * sizeof(uint32_t));
        return;
    }
    memset(self->framebuffer, 0, self->framebuffer_len * sizeof(uint32_t));
    // (The pins aren't claimed: the RP2350's gives them to the HSTX, gpio_set_function, and resets them at deinit.)
    active_picodvi = self;
    hw_picodvi_open(self->framebuffer, width, height, color_depth, self->pitch * sizeof(uint32_t), self->output_width);

    displayio_register(MP_OBJ_FROM_PTR(self));
}

bool common_hal_picodvi_framebuffer_deinited(picodvi_framebuffer_obj_t *self) {
    return self->framebuffer == NULL;
}

void common_hal_picodvi_framebuffer_deinit(picodvi_framebuffer_obj_t *self) {
    if (common_hal_picodvi_framebuffer_deinited(self)) {
        return;
    }
    for (int i = 12; i <= 19; ++i) {
        reset_pin_number(i);
    }
    hw_picodvi_close();
    if (active_picodvi == self) {
        active_picodvi = NULL;
    }
    picodvi_audioout_framebuffer_deinit(self);
    port_free(self->framebuffer);
    self->framebuffer = NULL;
    self->framebuffer_len = 0;
}

void common_hal_picodvi_framebuffer_refresh(picodvi_framebuffer_obj_t *self) {
    (void)self;                 // (the HSTX scans the buffer out continuously: so does the page's monitor)
}

int common_hal_picodvi_framebuffer_get_width(picodvi_framebuffer_obj_t *self) {
    return self->width;
}

int common_hal_picodvi_framebuffer_get_height(picodvi_framebuffer_obj_t *self) {
    return self->height;
}

int common_hal_picodvi_framebuffer_get_color_depth(picodvi_framebuffer_obj_t *self) {
    return self->color_depth;
}

bool common_hal_picodvi_framebuffer_get_grayscale(picodvi_framebuffer_obj_t *self) {
    return self->color_depth < 4;
}

int common_hal_picodvi_framebuffer_get_row_stride(picodvi_framebuffer_obj_t *self) {
    return self->pitch * sizeof(uint32_t);
}

int common_hal_picodvi_framebuffer_get_native_frames_per_second(picodvi_framebuffer_obj_t *self) {
    return self->output_width == 640 ? 60 : 70;
}

void common_hal_picodvi_framebuffer_wait_for_vblank(picodvi_framebuffer_obj_t *self) {
    // Until the next frame boundary, on the simulated clock (60 or 70 frames a second).
    uint32_t fps = common_hal_picodvi_framebuffer_get_native_frames_per_second(self);
    uint64_t now = mp_hal_ticks_ms();
    uint32_t period = 1000 / fps;
    mp_hal_delay_ms(period - (uint32_t)(now % period));
}

mp_int_t common_hal_picodvi_framebuffer_get_buffer(mp_obj_t self_in, mp_buffer_info_t *bufinfo, mp_uint_t flags) {
    picodvi_framebuffer_obj_t *self = (picodvi_framebuffer_obj_t *)self_in;
    (void)flags;
    bufinfo->buf = self->framebuffer;
    char typecode = 'B';
    if (self->color_depth == 16) {
        typecode = 'H';
    } else if (self->color_depth == 32) {
        typecode = 'I';
    }
    bufinfo->typecode = typecode;
    bufinfo->len = self->framebuffer_len * sizeof(uint32_t);
    return 0;
}
