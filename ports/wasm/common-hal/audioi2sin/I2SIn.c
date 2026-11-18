// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// audioi2sin.I2SIn: the host's microphone (16-bit samples, hw.audio_record) at the requested output depth (8, 16
// or 32 bits), mono or the same sample on both channels; as a source, 256 frames of live input a buffer.

#include <string.h>
#include "py/runtime.h"
#include "common-hal/audioi2sin/I2SIn.h"
#include "shared-bindings/audioi2sin/I2SIn.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hw_imports.h"

void common_hal_audioi2sin_i2sin_construct(audioi2sin_i2sin_obj_t *self,
    const mcu_pin_obj_t *bit_clock, const mcu_pin_obj_t *word_select,
    const mcu_pin_obj_t *data, const mcu_pin_obj_t *main_clock,
    uint32_t sample_rate, uint8_t bit_depth, uint8_t output_bit_depth,
    bool mono, bool left_justified, bool samples_signed, bool external_clock) {
    (void)left_justified; (void)external_clock;
    self->bit_clock = bit_clock;
    self->word_select = word_select;
    self->data = data;
    self->main_clock = main_clock;
    claim_pin(bit_clock);
    claim_pin(word_select);
    claim_pin(data);
    if (main_clock != NULL) {
        claim_pin(main_clock);
    }
    self->bit_depth = bit_depth;
    self->output_bit_depth = output_bit_depth ? output_bit_depth : 16;
    self->mono = mono;
    self->base.sample_rate = sample_rate;
    self->base.bits_per_sample = self->output_bit_depth;
    self->base.channel_count = mono ? 1 : 2;
    self->base.samples_signed = samples_signed;
    self->base.single_buffer = false;
    self->base.max_buffer_length = AUDIOI2SIN_STREAM_FRAMES * self->base.channel_count * (self->output_bit_depth / 8);
}

bool common_hal_audioi2sin_i2sin_deinited(audioi2sin_i2sin_obj_t *self) {
    return self->data == NULL;
}

void common_hal_audioi2sin_i2sin_deinit(audioi2sin_i2sin_obj_t *self) {
    if (common_hal_audioi2sin_i2sin_deinited(self)) {
        return;
    }
    reset_pin_number(self->bit_clock->number);
    reset_pin_number(self->word_select->number);
    reset_pin_number(self->data->number);
    if (self->main_clock != NULL) {
        reset_pin_number(self->main_clock->number);
    }
    self->data = NULL;
}

// frames of the microphone's samples into out, at the output depth and channels; returns the frames the host gave.
static uint32_t take(audioi2sin_i2sin_obj_t *self, uint8_t *out, uint32_t frames) {
    int16_t mic[AUDIOI2SIN_STREAM_FRAMES];
    uint32_t done = 0;
    while (done < frames) {
        uint32_t want = frames - done > AUDIOI2SIN_STREAM_FRAMES ? AUDIOI2SIN_STREAM_FRAMES : frames - done;
        int32_t got = hw_audio_record((uint8_t *)mic, want, self->base.sample_rate, 16);
        if (got <= 0) {
            break;
        }
        for (int32_t i = 0; i < got; i++) {
            int32_t v = mic[i];
            if (!self->base.samples_signed) {
                v += 32768;
            }
            for (int c = 0; c < self->base.channel_count; c++) {
                uint32_t at = (done + i) * self->base.channel_count + c;
                if (self->output_bit_depth == 8) {
                    out[at] = (uint8_t)(v >> 8);
                } else if (self->output_bit_depth == 32) {
                    ((int32_t *)out)[at] = v << 16;
                } else {
                    ((int16_t *)out)[at] = (int16_t)v;
                }
            }
        }
        done += got;
        if ((uint32_t)got < want) {
            break;
        }
    }
    return done;
}

uint32_t common_hal_audioi2sin_i2sin_record_to_buffer(audioi2sin_i2sin_obj_t *self, void *buffer, uint32_t length) {
    // (length: samples, as the binding counts them; on two channels, a frame is two.)  A board's I2S input clocks
    // in every sample, silence from a microphone that says nothing (or none wired), so all of length are
    // recorded: a shorter count means samples were missed, as the binding says.
    common_hal_audioi2sin_i2sin_fill_buffer(self, buffer, length / self->base.channel_count);
    return length;
}

uint8_t common_hal_audioi2sin_i2sin_get_bit_depth(audioi2sin_i2sin_obj_t *self) {
    return self->output_bit_depth;
}

uint32_t common_hal_audioi2sin_i2sin_get_sample_rate(audioi2sin_i2sin_obj_t *self) {
    return self->base.sample_rate;
}

bool common_hal_audioi2sin_i2sin_get_samples_signed(audioi2sin_i2sin_obj_t *self) {
    return self->base.samples_signed;
}

bool common_hal_audioi2sin_i2sin_get_overflow(audioi2sin_i2sin_obj_t *self) {
    return false;               // (the host's microphone never runs ahead of the reader)
}

void common_hal_audioi2sin_i2sin_fill_buffer(audioi2sin_i2sin_obj_t *self, uint8_t *buffer, uint32_t frames) {
    uint32_t got = take(self, buffer, frames);
    uint32_t frame_bytes = self->base.channel_count * (self->output_bit_depth / 8);
    if (got < frames) {         // silence for what the microphone hasn't given
        memset(buffer + got * frame_bytes, self->base.samples_signed ? 0 : 0x80, (frames - got) * frame_bytes);
    }
}

void common_hal_audioi2sin_i2sin_reset_buffer(audioi2sin_i2sin_obj_t *self, bool single_channel_output, uint8_t channel) {
    (void)self; (void)single_channel_output; (void)channel;
}

audioio_get_buffer_result_t common_hal_audioi2sin_i2sin_get_buffer(audioi2sin_i2sin_obj_t *self,
    bool single_channel_output, uint8_t channel, uint8_t **buffer, uint32_t *buffer_length) {
    (void)single_channel_output; (void)channel;
    common_hal_audioi2sin_i2sin_fill_buffer(self, self->stream, AUDIOI2SIN_STREAM_FRAMES);
    *buffer = self->stream;
    *buffer_length = AUDIOI2SIN_STREAM_FRAMES * self->base.channel_count * (self->output_bit_depth / 8);
    return GET_BUFFER_MORE_DATA;
}
