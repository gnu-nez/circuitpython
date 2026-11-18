// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"

// analogbufio.BufferedIn for the simulator: the pin's level at each sample's moment (js/bus.mjs: analogAt, an
// analog signal described, not stored), through a 12-bit ADC as the RP2's: 16-bit samples scaled to the full
// range (raw 12-bit when looping), 8-bit its top bits.  loop=True keeps filling the buffer in the background, a
// sample as its moment passes, as continuous DMA.
typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *pin;
    uint32_t sample_rate;
    uint8_t *loop_buffer;       // (loop=True: the buffer being filled)
    uint32_t loop_count;        // samples in it
    uint8_t loop_bytes;         // bytes a sample
    uint64_t loop_written;      // samples written since it began
    uint64_t loop_t0;           // raw ticks (1/1024 s) when it began
} analogbufio_bufferedin_obj_t;

void wasm_analogbufio_background(void);
void wasm_analogbufio_reset(void);
