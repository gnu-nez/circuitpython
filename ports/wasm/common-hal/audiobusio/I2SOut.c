// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// I2S (audiobusio.I2SOut): the port's audio "DMA" (port/audio_stream.c) pulls the sample as a board's does.

#include "py/runtime.h"
#include "common-hal/audiobusio/I2SOut.h"
#include "shared-bindings/audiobusio/I2SOut.h"
#include "shared-bindings/microcontroller/Pin.h"

void common_hal_audiobusio_i2sout_construct(audiobusio_i2sout_obj_t *self, const mcu_pin_obj_t *bit_clock, const mcu_pin_obj_t *word_select, const mcu_pin_obj_t *data, const mcu_pin_obj_t *main_clock, bool left_justified, bool external_clock, mp_int_t slot_bits) {
    (void)left_justified; (void)external_clock;
    // 16-bit slots only, as on every simulated chip's port (RP2, SAMD, nRF, and the ESP32-S2's first I2S version);
    // 32 is the newer ESP32s' alone.
    mp_arg_validate_int(slot_bits, 16, MP_QSTR_slot_bits);
    self->bit_clock = bit_clock;
    if (bit_clock != NULL) {
        claim_pin(bit_clock);
    }
    self->word_select = word_select;
    if (word_select != NULL) {
        claim_pin(word_select);
    }
    self->data = data;
    if (data != NULL) {
        claim_pin(data);
    }
    self->main_clock = main_clock;
    if (main_clock != NULL) {
        claim_pin(main_clock);
    }
    self->stream.sample = MP_OBJ_NULL;
    if (data != NULL) {
        wasm_audio_stream_set_pin(&self->stream, data->number);
    }
}

bool common_hal_audiobusio_i2sout_deinited(audiobusio_i2sout_obj_t *self) {
    return self->bit_clock == NULL;
}

void common_hal_audiobusio_i2sout_deinit(audiobusio_i2sout_obj_t *self) {
    if (common_hal_audiobusio_i2sout_deinited(self)) {
        return;
    }
    wasm_audio_stream_stop(&self->stream);
    if (self->bit_clock != NULL) {
        reset_pin_number(self->bit_clock->number);
        self->bit_clock = NULL;
    }
    if (self->word_select != NULL) {
        reset_pin_number(self->word_select->number);
        self->word_select = NULL;
    }
    if (self->data != NULL) {
        reset_pin_number(self->data->number);
        self->data = NULL;
    }
    if (self->main_clock != NULL) {
        reset_pin_number(self->main_clock->number);
        self->main_clock = NULL;
    }
}

void common_hal_audiobusio_i2sout_play(audiobusio_i2sout_obj_t *self, mp_obj_t sample, bool loop) {
    wasm_audio_stream_play(&self->stream, MP_OBJ_FROM_PTR(self), sample, loop);
}

void common_hal_audiobusio_i2sout_stop(audiobusio_i2sout_obj_t *self) {
    wasm_audio_stream_stop(&self->stream);
}

bool common_hal_audiobusio_i2sout_get_playing(audiobusio_i2sout_obj_t *self) {
    return wasm_audio_stream_playing(&self->stream);
}

void common_hal_audiobusio_i2sout_pause(audiobusio_i2sout_obj_t *self) {
    wasm_audio_stream_pause(&self->stream);
}

void common_hal_audiobusio_i2sout_resume(audiobusio_i2sout_obj_t *self) {
    wasm_audio_stream_resume(&self->stream);
}

bool common_hal_audiobusio_i2sout_get_paused(audiobusio_i2sout_obj_t *self) {
    return self->stream.sample != MP_OBJ_NULL && self->stream.paused;
}
