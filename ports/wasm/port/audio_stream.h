// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// The port's audio "DMA": CircuitPython's own audio outputs (common-hal/audioio, audiopwmio, audiobusio) pull
// their sample buffer by buffer (audiosample_get_buffer), as a board's DMA refills, and send each to the host as
// a stream (hw.audio_stream_*: js/audio/sink.mjs), 50 ms ahead of the simulated clock.

#pragma once

#include "py/obj.h"

typedef struct {
    mp_obj_t sample;            // what's playing (MP_OBJ_NULL: nothing)
    uint32_t host_id;           // the host's stream
    uint32_t rate;
    uint8_t bits, channels;
    bool sample_signed, loop, paused, done;
    uint64_t t0;                // raw ticks (1/1024 s) when the first frame plays (moved on by pauses)
    uint64_t paused_at;
    uint64_t frames;            // frames sent
    uint8_t route;              // where it comes out: the output's pin + 1, WASM_AUDIO_ROUTE_DVI, 0 not said
} wasm_audio_stream_t;
// The DVI port's sound (picodvi.AudioOut), as a stream's route.
#define WASM_AUDIO_ROUTE_DVI 255
// An output says where its sound comes out (its pin; the host lets the board decide what's heard: the Fruit Jam's
// I2S goes through its DAC), before it plays.
static inline void wasm_audio_stream_set_pin(wasm_audio_stream_t *s, uint8_t pin) {
    s->route = pin + 1;
}

void wasm_audio_stream_play(wasm_audio_stream_t *s, mp_obj_t owner, mp_obj_t sample, bool loop);
void wasm_audio_stream_stop(wasm_audio_stream_t *s);
bool wasm_audio_stream_playing(wasm_audio_stream_t *s);
void wasm_audio_stream_pause(wasm_audio_stream_t *s);
void wasm_audio_stream_resume(wasm_audio_stream_t *s);
// The background task's refill (supervisor/port.c), and a soft reboot's stop (port/port_step.c).
void wasm_audio_refill_paced(void);
void wasm_audio_reset(void);
