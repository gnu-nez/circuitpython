// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// a DAC (audioio.AudioOut, as on the SAMD and ESP32-S2): the port's audio "DMA" (port/audio_stream.c) pulls the sample as a board's does.

#include "py/runtime.h"
#include "common-hal/audioio/AudioOut.h"
#include "shared-bindings/audioio/AudioOut.h"
#include "shared-bindings/microcontroller/Pin.h"

void common_hal_audioio_audioout_construct(audioio_audioout_obj_t *self, const mcu_pin_obj_t *left_channel, const mcu_pin_obj_t *right_channel, uint16_t default_value) {
    (void)default_value;
    self->left_channel = left_channel;
    if (left_channel != NULL) {
        claim_pin(left_channel);
    }
    self->right_channel = right_channel;
    if (right_channel != NULL) {
        claim_pin(right_channel);
    }
    self->stream.sample = MP_OBJ_NULL;
    wasm_audio_stream_set_pin(&self->stream, left_channel->number);
}

bool common_hal_audioio_audioout_deinited(audioio_audioout_obj_t *self) {
    return self->left_channel == NULL;
}

void common_hal_audioio_audioout_deinit(audioio_audioout_obj_t *self) {
    if (common_hal_audioio_audioout_deinited(self)) {
        return;
    }
    wasm_audio_stream_stop(&self->stream);
    if (self->left_channel != NULL) {
        reset_pin_number(self->left_channel->number);
        self->left_channel = NULL;
    }
    if (self->right_channel != NULL) {
        reset_pin_number(self->right_channel->number);
        self->right_channel = NULL;
    }
}

void common_hal_audioio_audioout_play(audioio_audioout_obj_t *self, mp_obj_t sample, bool loop) {
    wasm_audio_stream_play(&self->stream, MP_OBJ_FROM_PTR(self), sample, loop);
}

void common_hal_audioio_audioout_stop(audioio_audioout_obj_t *self) {
    wasm_audio_stream_stop(&self->stream);
}

bool common_hal_audioio_audioout_get_playing(audioio_audioout_obj_t *self) {
    return wasm_audio_stream_playing(&self->stream);
}

void common_hal_audioio_audioout_pause(audioio_audioout_obj_t *self) {
    wasm_audio_stream_pause(&self->stream);
}

void common_hal_audioio_audioout_resume(audioio_audioout_obj_t *self) {
    wasm_audio_stream_resume(&self->stream);
}

bool common_hal_audioio_audioout_get_paused(audioio_audioout_obj_t *self) {
    return self->stream.sample != MP_OBJ_NULL && self->stream.paused;
}
