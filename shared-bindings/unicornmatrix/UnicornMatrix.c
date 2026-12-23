// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
// SPDX-FileCopyrightText: Copyright (c) 2022 Pimoroni Ltd (the PIO program, bitstream layout and gamma table)
//
// SPDX-License-Identifier: MIT

#include <string.h>

#include "py/objproperty.h"
#include "py/runtime.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "shared-bindings/unicornmatrix/UnicornMatrix.h"
#include "shared-bindings/util.h"
#include "shared-module/framebufferio/FramebufferDisplay.h"
#include "shared-module/displayio/lifetime.h"
#include "shared-module/displayio/proxy.h"

//| class UnicornMatrix:
//|     """A Unicorn's LED matrix, for framebufferio.FramebufferDisplay"""
//|
//|     def __init__(
//|         self,
//|         width: int,
//|         height: int,
//|         *,
//|         column_clock: microcontroller.Pin,
//|         column_data: microcontroller.Pin,
//|         row_bit_0: microcontroller.Pin,
//|         brightness: float = 1.0,
//|     ) -> None:
//|         """Start streaming to the matrix (dark until something is drawn).
//|
//|         :param int width: 53 (Galactic), 32 (Cosmic) or 16 (Stellar)
//|         :param int height: 11, 32 or 16
//|         :param ~microcontroller.Pin column_clock: the column shift registers' clock (the PIO's side-set pin)
//|         :param ~microcontroller.Pin column_data: the first of DATA, LATCH and BLANK, consecutive pins
//|         :param ~microcontroller.Pin row_bit_0: the first of the four consecutive row-select pins
//|         :param float brightness: 0.0 to 1.0, scaling every colour before gamma
//|         """
//|         ...
//|
static mp_obj_t unicornmatrix_unicornmatrix_make_new(const mp_obj_type_t *type, size_t n_args, size_t n_kw, const mp_obj_t *all_args) {
    enum { ARG_width, ARG_height, ARG_column_clock, ARG_column_data, ARG_row_bit_0, ARG_brightness };
    static const mp_arg_t allowed_args[] = {
        { MP_QSTR_width, MP_ARG_INT | MP_ARG_REQUIRED },
        { MP_QSTR_height, MP_ARG_INT | MP_ARG_REQUIRED },
        { MP_QSTR_column_clock, MP_ARG_OBJ | MP_ARG_KW_ONLY | MP_ARG_REQUIRED },
        { MP_QSTR_column_data, MP_ARG_OBJ | MP_ARG_KW_ONLY | MP_ARG_REQUIRED },
        { MP_QSTR_row_bit_0, MP_ARG_OBJ | MP_ARG_KW_ONLY | MP_ARG_REQUIRED },
        { MP_QSTR_brightness, MP_ARG_OBJ | MP_ARG_KW_ONLY, {.u_obj = MP_OBJ_NEW_SMALL_INT(1)} },
    };
    mp_arg_val_t args[MP_ARRAY_SIZE(allowed_args)];
    mp_arg_parse_all_kw_array(n_args, n_kw, all_args, MP_ARRAY_SIZE(allowed_args), allowed_args, args);
    const mcu_pin_obj_t *clock = validate_obj_is_free_pin(args[ARG_column_clock].u_obj, MP_QSTR_column_clock);
    const mcu_pin_obj_t *data = validate_obj_is_free_pin(args[ARG_column_data].u_obj, MP_QSTR_column_data);
    const mcu_pin_obj_t *row0 = validate_obj_is_free_pin(args[ARG_row_bit_0].u_obj, MP_QSTR_row_bit_0);
    // (CircuitPython 11's display lifetime, as rgbmatrix's: the native object can outlive the VM, as
    // supervisor.runtime.display; Python holds a proxy.)
    unicornmatrix_unicornmatrix_obj_t *self = displayio_native_init(NULL, &unicornmatrix_unicornmatrix_type, sizeof(*self), MP_OBJ_NULL, false);
    common_hal_unicornmatrix_unicornmatrix_construct(self, args[ARG_width].u_int, args[ARG_height].u_int,
        clock, data, row0, mp_obj_get_float(args[ARG_brightness].u_obj));
    return displayio_register(MP_OBJ_FROM_PTR(self));
}

static unicornmatrix_unicornmatrix_obj_t *native_matrix(mp_obj_t self_in) {
    return displayio_proxy_native(self_in, &unicornmatrix_unicornmatrix_type);
}

static void check_for_deinit(unicornmatrix_unicornmatrix_obj_t *self) {
    if (common_hal_unicornmatrix_unicornmatrix_deinited(self)) {
        raise_deinited_error();
    }
}

//|     def deinit(self) -> None:
//|         """Stop the matrix and release its pins."""
//|
static mp_obj_t unicornmatrix_unicornmatrix_deinit(mp_obj_t self_in) {
    displayio_bus_deinit_obj(self_in, &unicornmatrix_unicornmatrix_type);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(unicornmatrix_unicornmatrix_deinit_obj, unicornmatrix_unicornmatrix_deinit);

static mp_obj_t unicornmatrix_unicornmatrix___del__(mp_obj_t self_in) {
    displayio_bus_finalise(MP_OBJ_TO_PTR(self_in));
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(unicornmatrix_unicornmatrix___del___obj, unicornmatrix_unicornmatrix___del__);

//|     brightness: float
//|     """0.0 to 1.0; a FramebufferDisplay's brightness sets it too."""
//|
static mp_obj_t unicornmatrix_unicornmatrix_get_brightness(mp_obj_t self_in) {
    unicornmatrix_unicornmatrix_obj_t *self = native_matrix(self_in);
    check_for_deinit(self);
    return mp_obj_new_float(common_hal_unicornmatrix_unicornmatrix_get_brightness(self));
}
MP_DEFINE_CONST_FUN_OBJ_1(unicornmatrix_unicornmatrix_get_brightness_obj, unicornmatrix_unicornmatrix_get_brightness);

static mp_obj_t unicornmatrix_unicornmatrix_set_brightness(mp_obj_t self_in, mp_obj_t value) {
    unicornmatrix_unicornmatrix_obj_t *self = native_matrix(self_in);
    check_for_deinit(self);
    common_hal_unicornmatrix_unicornmatrix_set_brightness(self, mp_obj_get_float(value));
    common_hal_unicornmatrix_unicornmatrix_refresh(self);
    return mp_const_none;
}
MP_DEFINE_CONST_FUN_OBJ_2(unicornmatrix_unicornmatrix_set_brightness_obj, unicornmatrix_unicornmatrix_set_brightness);

MP_PROPERTY_GETSET(unicornmatrix_unicornmatrix_brightness_obj,
    (mp_obj_t)&unicornmatrix_unicornmatrix_get_brightness_obj,
    (mp_obj_t)&unicornmatrix_unicornmatrix_set_brightness_obj);

//|     def refresh(self) -> None:
//|         """Show the framebuffer now (a FramebufferDisplay does this itself)."""
//|
static mp_obj_t unicornmatrix_unicornmatrix_refresh(mp_obj_t self_in) {
    unicornmatrix_unicornmatrix_obj_t *self = native_matrix(self_in);
    check_for_deinit(self);
    common_hal_unicornmatrix_unicornmatrix_refresh(self);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(unicornmatrix_unicornmatrix_refresh_obj, unicornmatrix_unicornmatrix_refresh);

//|     width: int
//|     """53, 32 or 16."""
//|
static mp_obj_t unicornmatrix_unicornmatrix_get_width(mp_obj_t self_in) {
    unicornmatrix_unicornmatrix_obj_t *self = native_matrix(self_in);
    check_for_deinit(self);
    return MP_OBJ_NEW_SMALL_INT(self->width);
}
MP_DEFINE_CONST_FUN_OBJ_1(unicornmatrix_unicornmatrix_get_width_obj, unicornmatrix_unicornmatrix_get_width);
MP_PROPERTY_GETTER(unicornmatrix_unicornmatrix_width_obj, (mp_obj_t)&unicornmatrix_unicornmatrix_get_width_obj);

//|     height: int
//|     """11, 32 or 16."""
//|
static mp_obj_t unicornmatrix_unicornmatrix_get_height(mp_obj_t self_in) {
    unicornmatrix_unicornmatrix_obj_t *self = native_matrix(self_in);
    check_for_deinit(self);
    return MP_OBJ_NEW_SMALL_INT(self->height);
}
MP_DEFINE_CONST_FUN_OBJ_1(unicornmatrix_unicornmatrix_get_height_obj, unicornmatrix_unicornmatrix_get_height);
MP_PROPERTY_GETTER(unicornmatrix_unicornmatrix_height_obj, (mp_obj_t)&unicornmatrix_unicornmatrix_get_height_obj);

static const mp_rom_map_elem_t unicornmatrix_unicornmatrix_locals_dict_table[] = {
    { MP_ROM_QSTR(MP_QSTR___del__), MP_ROM_PTR(&unicornmatrix_unicornmatrix___del___obj) },
    { MP_ROM_QSTR(MP_QSTR_deinit), MP_ROM_PTR(&unicornmatrix_unicornmatrix_deinit_obj) },
    { MP_ROM_QSTR(MP_QSTR_brightness), MP_ROM_PTR(&unicornmatrix_unicornmatrix_brightness_obj) },
    { MP_ROM_QSTR(MP_QSTR_refresh), MP_ROM_PTR(&unicornmatrix_unicornmatrix_refresh_obj) },
    { MP_ROM_QSTR(MP_QSTR_width), MP_ROM_PTR(&unicornmatrix_unicornmatrix_width_obj) },
    { MP_ROM_QSTR(MP_QSTR_height), MP_ROM_PTR(&unicornmatrix_unicornmatrix_height_obj) },
};
static MP_DEFINE_CONST_DICT(unicornmatrix_unicornmatrix_locals_dict, unicornmatrix_unicornmatrix_locals_dict_table);

// The framebuffer protocol: what framebufferio.FramebufferDisplay calls, in C,
// from its background refresh (displayio renders the root group's changed
// areas into get_bufinfo's buffer, then calls swapbuffers).

// get_bufinfo can't raise: framebufferio calls it from the display's background
// refresh, where nothing would catch the error (and on a real board, from the
// displays' reset after code.py, where an uncaught error means safe mode).  A
// deinitialised matrix gives an empty buffer instead, which framebufferio
// takes as nothing to draw, as rgbmatrix's deinit leaves its buffer.
static void unicornmatrix_get_bufinfo(mp_obj_t self_in, mp_buffer_info_t *bufinfo) {
    unicornmatrix_unicornmatrix_obj_t *self = MP_OBJ_TO_PTR(self_in);
    if (common_hal_unicornmatrix_unicornmatrix_deinited(self)) {
        memset(bufinfo, 0, sizeof(*bufinfo));
        return;
    }
    *bufinfo = self->bufinfo;
}

static void unicornmatrix_swapbuffers(mp_obj_t self_in, uint8_t *dirty_row_bitmap) {
    common_hal_unicornmatrix_unicornmatrix_refresh(MP_OBJ_TO_PTR(self_in));
}

static void unicornmatrix_deinit_proto(mp_obj_t self_in) {
    common_hal_unicornmatrix_unicornmatrix_deinit(MP_OBJ_TO_PTR(self_in));
}

static void unicornmatrix_protocol_deinit(void *self) {
    common_hal_unicornmatrix_unicornmatrix_deinit(self);
}

static bool unicornmatrix_protocol_is_deinited(void *self) {
    return common_hal_unicornmatrix_unicornmatrix_deinited(self);
}

static float unicornmatrix_get_brightness_proto(mp_obj_t self_in) {
    return common_hal_unicornmatrix_unicornmatrix_get_brightness(MP_OBJ_TO_PTR(self_in));
}

static bool unicornmatrix_set_brightness_proto(mp_obj_t self_in, mp_float_t value) {
    common_hal_unicornmatrix_unicornmatrix_set_brightness(MP_OBJ_TO_PTR(self_in), value);
    common_hal_unicornmatrix_unicornmatrix_refresh(MP_OBJ_TO_PTR(self_in));
    return true;
}

static int unicornmatrix_get_width_proto(mp_obj_t self_in) {
    return ((unicornmatrix_unicornmatrix_obj_t *)MP_OBJ_TO_PTR(self_in))->width;
}

static int unicornmatrix_get_height_proto(mp_obj_t self_in) {
    return ((unicornmatrix_unicornmatrix_obj_t *)MP_OBJ_TO_PTR(self_in))->height;
}

static int unicornmatrix_get_color_depth_proto(mp_obj_t self_in) {
    return 32;          // 0x00RRGGBB per pixel, so the gamma table sees all 8 bits
}

static int unicornmatrix_get_bytes_per_cell_proto(mp_obj_t self_in) {
    return 1;
}

static int unicornmatrix_get_native_frames_per_second_proto(mp_obj_t self_in) {
    return 60;
}

static const framebuffer_p_t unicornmatrix_framebuffer_proto = {
    .displayio = {
        MP_PROTO_IMPLEMENT(MP_QSTR_protocol_framebuffer)
        .deinit = unicornmatrix_protocol_deinit,
        .is_deinited = unicornmatrix_protocol_is_deinited,
    },
    .get_bufinfo = unicornmatrix_get_bufinfo,
    .swapbuffers = unicornmatrix_swapbuffers,
    .deinit = unicornmatrix_deinit_proto,
    .get_width = unicornmatrix_get_width_proto,
    .get_height = unicornmatrix_get_height_proto,
    .get_color_depth = unicornmatrix_get_color_depth_proto,
    .get_bytes_per_cell = unicornmatrix_get_bytes_per_cell_proto,
    .get_native_frames_per_second = unicornmatrix_get_native_frames_per_second_proto,
    .get_brightness = unicornmatrix_get_brightness_proto,
    .set_brightness = unicornmatrix_set_brightness_proto,
};

static mp_int_t unicornmatrix_get_buffer(mp_obj_t self_in, mp_buffer_info_t *bufinfo, mp_uint_t flags) {
    unicornmatrix_unicornmatrix_obj_t *self = native_matrix(self_in);
    if (common_hal_unicornmatrix_unicornmatrix_deinited(self)) {
        return 1;
    }
    *bufinfo = self->bufinfo;
    return 0;
}

MP_DEFINE_CONST_OBJ_TYPE(
    unicornmatrix_unicornmatrix_type,
    MP_QSTR_UnicornMatrix,
    MP_TYPE_FLAG_HAS_SPECIAL_ACCESSORS,
    unary_op, displayio_unary_op,
    locals_dict, &unicornmatrix_unicornmatrix_locals_dict,
    make_new, unicornmatrix_unicornmatrix_make_new,
    buffer, unicornmatrix_get_buffer,
    protocol, &unicornmatrix_framebuffer_proto
    );
