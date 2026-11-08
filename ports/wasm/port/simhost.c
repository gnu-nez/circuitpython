// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/simhost.c — _simhost.request(channel, data) -> bytes: a request to the
// host's handler for a channel (js/bus.mjs hostHandlers), for stand-ins whose
// other side is in the host: the BLE air (modules/ble_sim/_bleio.py), and
// later the LoRa air.  OSError(ENODEV) when the host has no such channel.

#include <string.h>

#include "py/mperrno.h"
#include "py/runtime.h"
#include "port/hw_imports.h"

#define ANSWER_MAX (16384)

static mp_obj_t simhost_request(mp_obj_t channel, mp_obj_t data) {
    size_t chan_len;
    const char *chan = mp_obj_str_get_data(channel, &chan_len);
    mp_buffer_info_t buf;
    mp_get_buffer_raise(data, &buf, MP_BUFFER_READ);
    vstr_t answer;
    vstr_init_len(&answer, ANSWER_MAX);
    int32_t n = hw_host_request(chan, chan_len, buf.buf, buf.len, (uint8_t *)answer.buf, ANSWER_MAX);
    if (n < 0) {
        vstr_clear(&answer);
        mp_raise_OSError(n == -1 ? MP_ENODEV : MP_ENOMEM);
    }
    answer.len = n;
    return mp_obj_new_bytes_from_vstr(&answer);
}
static MP_DEFINE_CONST_FUN_OBJ_2(simhost_request_obj, simhost_request);

static const mp_rom_map_elem_t simhost_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR__simhost) },
    { MP_ROM_QSTR(MP_QSTR_request), MP_ROM_PTR(&simhost_request_obj) },
};
static MP_DEFINE_CONST_DICT(simhost_globals, simhost_globals_table);

const mp_obj_module_t simhost_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&simhost_globals,
};
MP_REGISTER_MODULE(MP_QSTR__simhost, simhost_module);
