// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/simaudio.c — _simaudio: hands audio samples to the page (WebAudio)
// or another host through the hw.audio_* imports.  The audioio stand-in
// (modules/audio_sim/audioio.py) calls it when a sample plays.
//
//   play(buffer, sample_rate, bits, channels, signed, loop) -> id
//   stop(id)
//   pause(id, paused)
//   play_encoded(buffer, kind, loop, ms) -> id    an encoded file (kind 0: MP3) for the host to decode; ms: its length
//   record(buffer, n, sample_rate) -> n            n samples from the microphone (the buffer's type: 'H' 16-bit, 'B' 8-bit)

#include "py/runtime.h"
#include "port/hw_imports.h"

// bits 0: take the size and signedness from the buffer's type, as the C
// RawSample does (array 'H' 16-bit unsigned, 'h' signed, 'b' 8-bit signed,
// 'B' / bytes 8-bit unsigned).
static mp_obj_t simaudio_play(size_t n_args, const mp_obj_t *args) {
    mp_buffer_info_t buf;
    mp_get_buffer_raise(args[0], &buf, MP_BUFFER_READ);
    mp_int_t bits = mp_obj_get_int(args[2]);
    bool is_signed = mp_obj_is_true(args[4]);
    if (bits == 0) {
        char t = buf.typecode;
        bits = (t == 'H' || t == 'h') ? 16 : 8;
        is_signed = (t == 'h' || t == 'b');
    }
    return mp_obj_new_int(hw_audio_play(buf.buf, buf.len, mp_obj_get_int(args[1]), bits,
        mp_obj_get_int(args[3]), is_signed, mp_obj_is_true(args[5])));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simaudio_play_obj, 6, 6, simaudio_play);

static mp_obj_t simaudio_play_encoded(size_t n_args, const mp_obj_t *args) {
    mp_buffer_info_t buf;
    mp_get_buffer_raise(args[0], &buf, MP_BUFFER_READ);
    return mp_obj_new_int(hw_audio_play_encoded(buf.buf, buf.len, mp_obj_get_int(args[1]),
        mp_obj_is_true(args[2]), mp_obj_get_int(args[3])));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simaudio_play_encoded_obj, 4, 4, simaudio_play_encoded);

static mp_obj_t simaudio_record(size_t n_args, const mp_obj_t *args) {
    mp_buffer_info_t buf;
    mp_get_buffer_raise(args[0], &buf, MP_BUFFER_WRITE);
    uint32_t bits = (buf.typecode == 'H' || buf.typecode == 'h') ? 16 : 8;
    mp_int_t n = mp_obj_get_int(args[1]);
    mp_int_t room = buf.len / (bits / 8);
    if (n > room) {
        n = room;
    }
    return mp_obj_new_int(hw_audio_record(buf.buf, n, mp_obj_get_int(args[2]), bits));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simaudio_record_obj, 3, 3, simaudio_record);

static mp_obj_t simaudio_stop(mp_obj_t id) {
    hw_audio_stop(mp_obj_get_int(id));
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(simaudio_stop_obj, simaudio_stop);

static mp_obj_t simaudio_pause(mp_obj_t id, mp_obj_t paused) {
    hw_audio_pause(mp_obj_get_int(id), mp_obj_is_true(paused));
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_2(simaudio_pause_obj, simaudio_pause);

static const mp_rom_map_elem_t simaudio_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR__simaudio) },
    { MP_ROM_QSTR(MP_QSTR_play), MP_ROM_PTR(&simaudio_play_obj) },
    { MP_ROM_QSTR(MP_QSTR_stop), MP_ROM_PTR(&simaudio_stop_obj) },
    { MP_ROM_QSTR(MP_QSTR_pause), MP_ROM_PTR(&simaudio_pause_obj) },
    { MP_ROM_QSTR(MP_QSTR_play_encoded), MP_ROM_PTR(&simaudio_play_encoded_obj) },
    { MP_ROM_QSTR(MP_QSTR_record), MP_ROM_PTR(&simaudio_record_obj) },
};
static MP_DEFINE_CONST_DICT(simaudio_globals, simaudio_globals_table);

const mp_obj_module_t simaudio_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&simaudio_globals,
};
MP_REGISTER_MODULE(MP_QSTR__simaudio, simaudio_module);
