// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// picodvi.AudioOut, as the RP2350's (ports/raspberrypi/common-hal/picodvi/AudioOut.c, CircuitPython 11): one for each
// framebuffer ("framebuffer in use"), in a 640-pixel-wide mode only ("Invalid framebuffer": the audio rides in the
// 640x480 signal's horizontal sync); the rates every DVI sink takes, 32000, 44100 and 48000 Hz ("Invalid
// sample_rate"), one or two channels, 8- or 16-bit samples; the AudioOut lasts as long as its framebuffer.  The sound
// is pulled by the port's audio "DMA" (port/audio_stream.c) and played by the host.  A board whose DVI port is in its
// pins (the Fruit Jam) has its own AudioOut, supervisor.runtime.audio, made with the display it starts at boot
// (picodvi_autoconstruct): static, it outlives each VM, which stops its sound.
#include <string.h>
#include "py/runtime.h"
#include "bindings/picodvi/AudioOut.h"
#include "common-hal/picodvi/AudioOut.h"
#include "shared-module/audiocore/__init__.h"
#include "shared-bindings/supervisor/Runtime.h"

#if defined(DEFAULT_DVI_BUS_CLK_DP)
picodvi_audioout_obj_t picodvi_board_audioout = {
    .base = { .type = &mp_type_NoneType },
};

static bool is_board_audioout(const picodvi_audioout_obj_t *self) {
    return self == &picodvi_board_audioout;
}
#else
static bool is_board_audioout(const picodvi_audioout_obj_t *self) {
    (void)self;
    return false;
}
#endif

static void set_sample(picodvi_audioout_obj_t *self, mp_obj_t sample) {
    self->sample = sample;
    if (self->framebuffer != NULL) {
        picodvi_framebuffer_set_audioout_sample(self->framebuffer, sample);
    }
}

void picodvi_audioout_framebuffer_deinit(picodvi_framebuffer_obj_t *framebuffer) {
    // An AudioOut lives as long as its framebuffer.
    if (framebuffer->audioout != MP_OBJ_NULL) {
        picodvi_audioout_obj_t *audioout = MP_OBJ_TO_PTR(framebuffer->audioout);
        wasm_audio_stream_stop(&audioout->stream);
        audioout->sample = MP_OBJ_NULL;
        audioout->framebuffer = NULL;
        picodvi_framebuffer_set_audioout(framebuffer, MP_OBJ_NULL);
        if (is_board_audioout(audioout)) {
            audioout->base.type = &mp_type_NoneType;
        }
    }
}

void common_hal_picodvi_audioout_construct(picodvi_audioout_obj_t *self, picodvi_framebuffer_obj_t *framebuffer) {
    if (framebuffer->audioout != MP_OBJ_NULL) {
        mp_raise_RuntimeError_varg(MP_ERROR_TEXT("%q in use"), MP_QSTR_framebuffer);
    }
    if (framebuffer->output_width != 640) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("Invalid %q"), MP_QSTR_framebuffer);
    }
    self->framebuffer = framebuffer;
    self->stream.sample = MP_OBJ_NULL;
    self->stream.route = WASM_AUDIO_ROUTE_DVI;
    set_sample(self, MP_OBJ_NULL);
    // The framebuffer keeps this object alive.
    picodvi_framebuffer_set_audioout(framebuffer, MP_OBJ_FROM_PTR(self));
}

// The VM ends (reset_port): an AudioOut on a framebuffer that outlives it goes, as its sample, on the VM's heap, does.
void picodvi_audioout_reset(void) {
    if (active_picodvi == NULL || active_picodvi->audioout == MP_OBJ_NULL) {
        return;
    }
    picodvi_audioout_obj_t *self = MP_OBJ_TO_PTR(active_picodvi->audioout);
    if (is_board_audioout(self)) {
        common_hal_picodvi_audioout_stop(self);
        return;
    }
    common_hal_picodvi_audioout_deinit(self);
}

#if defined(DEFAULT_DVI_BUS_CLK_DP)
bool picodvi_audioout_construct_board(picodvi_framebuffer_obj_t *framebuffer) {
    picodvi_audioout_obj_t *self = &picodvi_board_audioout;
    if (framebuffer->output_width != 640 || framebuffer->audioout != MP_OBJ_NULL) {
        return false;
    }
    memset(self, 0, sizeof(*self));
    self->base.type = &picodvi_audioout_type;
    self->framebuffer = framebuffer;
    self->stream.sample = MP_OBJ_NULL;
    self->stream.route = WASM_AUDIO_ROUTE_DVI;
    set_sample(self, MP_OBJ_NULL);
    picodvi_framebuffer_set_audioout(framebuffer, MP_OBJ_FROM_PTR(self));
    return true;
}

mp_obj_t common_hal_supervisor_runtime_get_audio(void) {
    if (picodvi_board_audioout.base.type != &picodvi_audioout_type) {
        return mp_const_none;
    }
    return MP_OBJ_FROM_PTR(&picodvi_board_audioout);
}
#endif

bool common_hal_picodvi_audioout_deinited(picodvi_audioout_obj_t *self) {
    return self->framebuffer == NULL;
}

void common_hal_picodvi_audioout_deinit(picodvi_audioout_obj_t *self) {
    if (common_hal_picodvi_audioout_deinited(self)) {
        return;
    }
    common_hal_picodvi_audioout_stop(self);
    picodvi_framebuffer_set_audioout(self->framebuffer, MP_OBJ_NULL);
    self->framebuffer = NULL;
    if (is_board_audioout(self)) {
        self->base.type = &mp_type_NoneType;
    }
}

void common_hal_picodvi_audioout_play(picodvi_audioout_obj_t *self, mp_obj_t sample, bool loop) {
    audiosample_base_t *base = audiosample_check(sample);
    if (base->sample_rate != 32000 && base->sample_rate != 44100 && base->sample_rate != 48000) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("Invalid %q"), MP_QSTR_sample_rate);
    }
    mp_arg_validate_int_range(base->channel_count, 1, 2, MP_QSTR_channel_count);
    if (base->bits_per_sample != 8 && base->bits_per_sample != 16) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("Invalid %q"), MP_QSTR_bits_per_sample);
    }
    common_hal_picodvi_audioout_stop(self);
    set_sample(self, sample);
    wasm_audio_stream_play(&self->stream, MP_OBJ_FROM_PTR(self), sample, loop);
}

void common_hal_picodvi_audioout_stop(picodvi_audioout_obj_t *self) {
    set_sample(self, MP_OBJ_NULL);
    wasm_audio_stream_stop(&self->stream);
}

bool common_hal_picodvi_audioout_get_playing(picodvi_audioout_obj_t *self) {
    return self->sample != MP_OBJ_NULL && wasm_audio_stream_playing(&self->stream);
}

void common_hal_picodvi_audioout_pause(picodvi_audioout_obj_t *self) {
    wasm_audio_stream_pause(&self->stream);
}

void common_hal_picodvi_audioout_resume(picodvi_audioout_obj_t *self) {
    wasm_audio_stream_resume(&self->stream);
}

bool common_hal_picodvi_audioout_get_paused(picodvi_audioout_obj_t *self) {
    return self->stream.sample != MP_OBJ_NULL && self->stream.paused;
}
