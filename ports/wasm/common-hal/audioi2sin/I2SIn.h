// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"
#include "shared-module/audiocore/__init__.h"

// audioi2sin.I2SIn for the simulator: an I2S microphone, its samples the host's (hw.audio_record: a microphone
// part, or the page's microphone), recorded to a buffer or played as a live source (the audiosample protocol),
// as the RP2 port's I2SIn is both.
#define AUDIOI2SIN_STREAM_FRAMES (256)

typedef struct {
    audiosample_base_t base;
    const mcu_pin_obj_t *bit_clock, *word_select, *data, *main_clock;
    uint8_t bit_depth;          // the microphone's
    uint8_t output_bit_depth;   // the buffers'
    bool mono;
    uint8_t stream[AUDIOI2SIN_STREAM_FRAMES * 2 * 4];
} audioi2sin_i2sin_obj_t;
