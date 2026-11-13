// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/simpulse.c — _simpulse: pulse trains between a pin and the device on
// it (an IR receiver or LED; js/devices/ir.mjs), for the pulseio stand-in
// (modules/pulseio_sim).
//
//   read(pin, buf) -> n          pulse lengths (µs) received since the last read, into buf (array 'H')
//   send(pin, pulses[, frequency, duty])  pulse lengths (µs) sent out of the pin (array 'H'), each mark
//                                a carrier at frequency (Hz) and duty (0-65535): PulseOut's

#include "py/runtime.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hw_imports.h"

static mp_obj_t simpulse_read(mp_obj_t pin_in, mp_obj_t buf_in) {
    const mcu_pin_obj_t *pin = validate_obj_is_pin(pin_in, MP_QSTR_pin);
    mp_buffer_info_t buf;
    mp_get_buffer_raise(buf_in, &buf, MP_BUFFER_WRITE);
    return mp_obj_new_int(hw_pulse_read(pin->number, buf.buf, buf.len / 2));
}
static MP_DEFINE_CONST_FUN_OBJ_2(simpulse_read_obj, simpulse_read);

static mp_obj_t simpulse_send(size_t n_args, const mp_obj_t *args) {
    const mcu_pin_obj_t *pin = validate_obj_is_pin(args[0], MP_QSTR_pin);
    mp_buffer_info_t buf;
    mp_get_buffer_raise(args[1], &buf, MP_BUFFER_READ);
    uint32_t frequency = n_args > 2 ? (uint32_t)mp_obj_get_int(args[2]) : 38000;
    uint32_t duty = n_args > 3 ? (uint32_t)mp_obj_get_int(args[3]) : 32768;
    hw_pulse_send(pin->number, buf.buf, buf.len / 2, frequency, duty);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simpulse_send_obj, 2, 4, simpulse_send);

static const mp_rom_map_elem_t simpulse_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR__simpulse) },
    { MP_ROM_QSTR(MP_QSTR_read), MP_ROM_PTR(&simpulse_read_obj) },
    { MP_ROM_QSTR(MP_QSTR_send), MP_ROM_PTR(&simpulse_send_obj) },
};
static MP_DEFINE_CONST_DICT(simpulse_globals, simpulse_globals_table);

const mp_obj_module_t simpulse_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&simpulse_globals,
};
MP_REGISTER_MODULE(MP_QSTR__simpulse, simpulse_module);
