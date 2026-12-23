// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// The port's audio "DMA" (port/audio_stream.h).  An output that plays registers itself (its object, a root the
// collector marks: real ports keep their DMA's samples alive the same way); the background task refills each
// stream to a quarter second ahead of the simulated clock; a stream ends when its sample is done and the host
// has played its last frame (or at stop), and a looping one starts its sample again.

#include "py/runtime.h"
#include "py/nlr.h"
#include "py/mpstate.h"
#include "port/audio_stream.h"
#include "port/hw_imports.h"
#include "shared-module/audiocore/__init__.h"
#include "supervisor/port.h"

#define WASM_AUDIO_OUTPUTS (4)
MP_REGISTER_ROOT_POINTER(mp_obj_t wasm_audio_owners[4]);
static wasm_audio_stream_t *_streams[WASM_AUDIO_OUTPUTS];

static uint64_t now_ticks(void) {
    return port_get_raw_ticks(NULL);
}

static void forget(wasm_audio_stream_t *s) {
    for (int i = 0; i < WASM_AUDIO_OUTPUTS; i++) {
        if (_streams[i] == s) {
            _streams[i] = NULL;
            MP_STATE_VM(wasm_audio_owners)[i] = MP_OBJ_NULL;
        }
    }
}

static void finish(wasm_audio_stream_t *s) {
    if (s->sample != MP_OBJ_NULL) {
        hw_audio_stream_close(s->host_id);
    }
    s->sample = MP_OBJ_NULL;
    forget(s);
}

// One buffer for a stream short of 50 ms ahead (true: it pulled one).  The pacing a board's DMA has: a buffer at
// a time, CircuitPython's background callbacks run between (wasm_audio_refill_paced), so a sample that refills its
// own input from one (audiomp3's MP3Decoder) has it before the next buffer is asked for.  (Several at once drained
// the decoder's input before its refill ran: its get_buffer reports an empty input as an error, and an MP3 from a
// card stopped a fifth of a second in.)
// Refill to 50 ms ahead of what has played: a board's DMA runs a buffer or two ahead, so a live source's changes
// (a Mixer voice started, a synthio note, an effect's setting) are heard as soon; 50 ms covers the time between
// the simulator's background ticks.  (A quarter second, as first written, made a voice started on a playing
// Mixer a quarter second late.)
// (Set while a sample's get_buffer runs: a pull never starts inside another.  A sample that reads its file through
// Python (an MP3 on a card whose block device is a Python stand-in, sdcardio) runs the VM, whose hooks run the
// background tasks, this refill among them: the decoder was pulled again in the middle of decoding, came apart,
// and its sound stopped a fifth of a second in, as often as the timing let the nested pull in.  On a board the
// DMA's refill isn't re-entered so: the card's driver is C.)
static bool _pulling;

static bool refill_one(wasm_audio_stream_t *s) {
    if (_pulling || s->sample == MP_OBJ_NULL || s->paused || s->done) {
        return false;
    }
    uint64_t played = ((now_ticks() - s->t0) * s->rate) / 1024;
    if (s->frames >= played + s->rate / 20) {
        return false;
    }
    uint8_t *buffer = NULL;
    uint32_t length = 0;
    // (Guarded: a sample's get_buffer can raise (a read error from its file); with no handler that would be a fatal
    // "uncaught NLR".  An error ends the stream, as a DMA's source running dry.)
    audioio_get_buffer_result_t r;
    nlr_buf_t nlr;
    _pulling = true;
    if (nlr_push(&nlr) == 0) {
        r = audiosample_get_buffer(s->sample, false, 0, &buffer, &length);
        nlr_pop();
    } else {
        r = GET_BUFFER_ERROR;
        length = 0;
    }
    _pulling = false;
    if (r == GET_BUFFER_ERROR) {
        s->done = true;
        return false;
    }
    if (length) {
        hw_audio_stream_write(s->host_id, buffer, length);
        s->frames += length / (s->bits / 8) / s->channels;
    }
    if (r == GET_BUFFER_DONE) {
        if (s->loop) {
            audiosample_reset_buffer(s->sample, false, 0);
        } else {
            s->done = true;
        }
    }
    return true;
}

static void refill(wasm_audio_stream_t *s) {
    for (int guard = 64; guard > 0 && refill_one(s); guard--) {
    }
}

void wasm_audio_stream_play(wasm_audio_stream_t *s, mp_obj_t owner, mp_obj_t sample, bool loop) {
    wasm_audio_stream_stop(s);
    audiosample_base_t *base = audiosample_check(sample);
    s->rate = base->sample_rate ? base->sample_rate : 16000;
    s->bits = base->bits_per_sample;
    s->channels = base->channel_count ? base->channel_count : 1;
    s->sample_signed = base->samples_signed;
    s->loop = loop;
    s->paused = false;
    s->done = false;
    s->frames = 0;
    audiosample_reset_buffer(sample, false, 0);
    s->host_id = hw_audio_stream_open(s->rate, s->bits, s->channels, s->sample_signed, loop);
    if (s->route != 0) {
        hw_audio_stream_route(s->host_id, s->route);
    }
    s->sample = sample;
    s->t0 = now_ticks();
    for (int i = 0; i < WASM_AUDIO_OUTPUTS; i++) {
        if (_streams[i] == NULL) {
            _streams[i] = s;
            MP_STATE_VM(wasm_audio_owners)[i] = owner;
            break;
        }
    }
    refill(s);
}

void wasm_audio_stream_stop(wasm_audio_stream_t *s) {
    if (s->sample != MP_OBJ_NULL) {
        hw_audio_stop(s->host_id);
    }
    finish(s);
}

bool wasm_audio_stream_playing(wasm_audio_stream_t *s) {
    if (s->sample == MP_OBJ_NULL) {
        return false;
    }
    if (s->done && !s->paused) {
        uint64_t end = s->t0 + (s->frames * 1024) / s->rate;
        if (now_ticks() >= end) {
            finish(s);
            return false;
        }
    }
    return true;
}

void wasm_audio_stream_pause(wasm_audio_stream_t *s) {
    if (s->sample == MP_OBJ_NULL || s->paused) {
        return;
    }
    s->paused = true;
    s->paused_at = now_ticks();
    hw_audio_pause(s->host_id, 1);
}

void wasm_audio_stream_resume(wasm_audio_stream_t *s) {
    if (s->sample == MP_OBJ_NULL || !s->paused) {
        return;
    }
    s->t0 += now_ticks() - s->paused_at;
    s->paused = false;
    hw_audio_pause(s->host_id, 0);
    refill(s);
}

// After the background callbacks (port/vm_abort.c's wasm_background_run_all): a buffer per stream at a time, the
// callbacks run between, until each is 50 ms ahead; then the streams that have finished end.
void wasm_audio_refill_paced(void) {
    extern void background_callback_run_all(void);
    for (int round = 0; round < 64; round++) {
        bool any = false;
        for (int i = 0; i < WASM_AUDIO_OUTPUTS; i++) {
            if (_streams[i] != NULL && refill_one(_streams[i])) {
                any = true;
            }
        }
        if (!any) {
            break;
        }
        background_callback_run_all();      // (a decoder's input refill, queued by its get_buffer)
    }
    for (int i = 0; i < WASM_AUDIO_OUTPUTS; i++) {
        if (_streams[i] != NULL) {
            (void)wasm_audio_stream_playing(_streams[i]);    // (ends a stream that has finished)
        }
    }
}

void wasm_audio_reset(void) {
    for (int i = 0; i < WASM_AUDIO_OUTPUTS; i++) {
        if (_streams[i] != NULL) {
            wasm_audio_stream_stop(_streams[i]);
        }
    }
}
