// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// picodvi.AudioOut for the simulator, as the RP2350's (ports/raspberrypi/common-hal/picodvi/AudioOut.c): its rules; the
// sound, which a board sends in the DVI signal's data islands, pulled by the port's audio "DMA" (port/audio_stream.c)
// and played by the host, as the monitor's speakers would.
#pragma once
#include "py/obj.h"
#include "common-hal/picodvi/Framebuffer.h"
#include "port/audio_stream.h"

typedef struct {
    mp_obj_base_t base;
    picodvi_framebuffer_obj_t *framebuffer;     // (NULL: deinitialised)
    mp_obj_t sample;
    wasm_audio_stream_t stream;
} picodvi_audioout_obj_t;

void picodvi_audioout_framebuffer_deinit(picodvi_framebuffer_obj_t *framebuffer);
void picodvi_audioout_reset(void);
bool picodvi_audioout_construct_board(picodvi_framebuffer_obj_t *framebuffer);
extern picodvi_audioout_obj_t picodvi_board_audioout;
