// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/simpio.c — _simpio: hands an rp2pio state machine's program, its pin
// set-up, and the data it's given to the host (js/devices/pio.mjs), for the
// rp2pio stand-in (modules/rp2pio_sim).  A looping background write passes
// the buffer's address: the host reads it from memory, so the program's
// changes to it show at once, as with DMA on a board.
//
//   start(sm, program, cfg_json)   write(sm, data)   loop(sm, buffer)   stop(sm)   deinit(sm)

#include <stdio.h>
#include <string.h>

#include "py/binary.h"
#include "py/runtime.h"
#include "port/hw_imports.h"

static mp_obj_t simpio_op(uint32_t op, mp_obj_t sm, mp_obj_t data, mp_obj_t cfg) {
    mp_buffer_info_t buf = { .buf = NULL, .len = 0 };
    if (data != mp_const_none) {
        mp_get_buffer_raise(data, &buf, MP_BUFFER_READ);
    }
    size_t cfg_len = 0;
    const char *cfg_str = cfg == mp_const_none ? NULL : mp_obj_str_get_data(cfg, &cfg_len);
    return mp_obj_new_int(hw_pio(op, mp_obj_get_int(sm), buf.buf, buf.len, cfg_str, cfg_len));
}

static mp_obj_t simpio_start(mp_obj_t sm, mp_obj_t program, mp_obj_t cfg) { return simpio_op(0, sm, program, cfg); }
static MP_DEFINE_CONST_FUN_OBJ_3(simpio_start_obj, simpio_start);
// A write says its element size too (the buffer's own: a bytearray 8-bit, array 'H' 16, 'L' 32), as a
// loop does below: each element is one word into the TX FIFO.
static mp_obj_t simpio_write(mp_obj_t sm, mp_obj_t data) {
    mp_buffer_info_t buf;
    mp_get_buffer_raise(data, &buf, MP_BUFFER_READ);
    char cfg[16];
    snprintf(cfg, sizeof(cfg), "%d", (int)mp_binary_get_size('@', buf.typecode, NULL));
    return simpio_op(1, sm, data, mp_obj_new_str(cfg, strlen(cfg)));
}
static MP_DEFINE_CONST_FUN_OBJ_2(simpio_write_obj, simpio_write);
// A loop tells the host its element size too: rp2pio's DMA moves one element
// per transfer (bytearray: 8-bit, array 'H': 16, 'L' or memoryview.cast('L'):
// 32), and the PIO's FIFO gets a 32-bit word per transfer, a narrower one
// repeated across it, so the host can read the data as the state machine would.
static mp_obj_t simpio_loop(mp_obj_t sm, mp_obj_t data) {
    mp_buffer_info_t buf;
    mp_get_buffer_raise(data, &buf, MP_BUFFER_READ);
    char cfg[16];
    snprintf(cfg, sizeof(cfg), "%d", (int)mp_binary_get_size('@', buf.typecode, NULL));
    return simpio_op(2, sm, data, mp_obj_new_str(cfg, strlen(cfg)));
}
static MP_DEFINE_CONST_FUN_OBJ_2(simpio_loop_obj, simpio_loop);
static mp_obj_t simpio_stop(mp_obj_t sm) { return simpio_op(3, sm, mp_const_none, mp_const_none); }
static MP_DEFINE_CONST_FUN_OBJ_1(simpio_stop_obj, simpio_stop);
static mp_obj_t simpio_deinit(mp_obj_t sm) { return simpio_op(4, sm, mp_const_none, mp_const_none); }
static MP_DEFINE_CONST_FUN_OBJ_1(simpio_deinit_obj, simpio_deinit);

static const mp_rom_map_elem_t simpio_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR__simpio) },
    { MP_ROM_QSTR(MP_QSTR_start), MP_ROM_PTR(&simpio_start_obj) },
    { MP_ROM_QSTR(MP_QSTR_write), MP_ROM_PTR(&simpio_write_obj) },
    { MP_ROM_QSTR(MP_QSTR_loop), MP_ROM_PTR(&simpio_loop_obj) },
    { MP_ROM_QSTR(MP_QSTR_stop), MP_ROM_PTR(&simpio_stop_obj) },
    { MP_ROM_QSTR(MP_QSTR_deinit), MP_ROM_PTR(&simpio_deinit_obj) },
};
static MP_DEFINE_CONST_DICT(simpio_globals, simpio_globals_table);

const mp_obj_module_t simpio_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&simpio_globals,
};
MP_REGISTER_MODULE(MP_QSTR__simpio, simpio_module);
