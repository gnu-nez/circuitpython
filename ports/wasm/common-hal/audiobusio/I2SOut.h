// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"
#include "port/audio_stream.h"

// I2S (audiobusio.I2SOut) for the simulator: its pins claimed, its samples pulled by the port's audio "DMA" (port/audio_stream.c)
// and played by the host.
typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *bit_clock;
    const mcu_pin_obj_t *word_select;
    const mcu_pin_obj_t *data;
    const mcu_pin_obj_t *main_clock;
    wasm_audio_stream_t stream;
} audiobusio_i2sout_obj_t;
