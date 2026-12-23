// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// PWM audio (audiopwmio.PWMAudioOut, as on the RP2040, RP2350 and nRF52840): the port's audio "DMA" (port/audio_stream.c) pulls the sample as a board's does.

#include "py/runtime.h"
#include "common-hal/audiopwmio/PWMAudioOut.h"
#include "shared-bindings/audiopwmio/PWMAudioOut.h"
#include "shared-bindings/microcontroller/Pin.h"

void common_hal_audiopwmio_pwmaudioout_construct(audiopwmio_pwmaudioout_obj_t *self, const mcu_pin_obj_t *left_channel, const mcu_pin_obj_t *right_channel, uint16_t default_value) {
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

bool common_hal_audiopwmio_pwmaudioout_deinited(audiopwmio_pwmaudioout_obj_t *self) {
    return self->left_channel == NULL;
}

void common_hal_audiopwmio_pwmaudioout_deinit(audiopwmio_pwmaudioout_obj_t *self) {
    if (common_hal_audiopwmio_pwmaudioout_deinited(self)) {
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

void common_hal_audiopwmio_pwmaudioout_play(audiopwmio_pwmaudioout_obj_t *self, mp_obj_t sample, bool loop) {
    wasm_audio_stream_play(&self->stream, MP_OBJ_FROM_PTR(self), sample, loop);
}

void common_hal_audiopwmio_pwmaudioout_stop(audiopwmio_pwmaudioout_obj_t *self) {
    wasm_audio_stream_stop(&self->stream);
}

bool common_hal_audiopwmio_pwmaudioout_get_playing(audiopwmio_pwmaudioout_obj_t *self) {
    return wasm_audio_stream_playing(&self->stream);
}

void common_hal_audiopwmio_pwmaudioout_pause(audiopwmio_pwmaudioout_obj_t *self) {
    wasm_audio_stream_pause(&self->stream);
}

void common_hal_audiopwmio_pwmaudioout_resume(audiopwmio_pwmaudioout_obj_t *self) {
    wasm_audio_stream_resume(&self->stream);
}

bool common_hal_audiopwmio_pwmaudioout_get_paused(audiopwmio_pwmaudioout_obj_t *self) {
    return self->stream.sample != MP_OBJ_NULL && self->stream.paused;
}
