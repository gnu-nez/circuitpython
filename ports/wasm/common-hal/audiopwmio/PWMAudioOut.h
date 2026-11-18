// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"
#include "port/audio_stream.h"

// PWM audio (audiopwmio.PWMAudioOut, as on the RP2040, RP2350 and nRF52840) for the simulator: its pins claimed, its samples pulled by the port's audio "DMA" (port/audio_stream.c)
// and played by the host.
typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *left_channel;
    const mcu_pin_obj_t *right_channel;
    wasm_audio_stream_t stream;
} audiopwmio_pwmaudioout_obj_t;
