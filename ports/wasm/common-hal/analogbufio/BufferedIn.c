// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#include "py/runtime.h"
#include "py/mphal.h"
#include "py/mpstate.h"
#include "common-hal/analogbufio/BufferedIn.h"
#include "shared-bindings/analogbufio/BufferedIn.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "supervisor/port.h"
#include "port/hw_imports.h"
#include "port/hal.h"
#include "port/constants.h"

MP_REGISTER_ROOT_POINTER(mp_obj_t wasm_analogbufio_looping);   // (the one looping, kept alive as a DMA's buffer)
static analogbufio_bufferedin_obj_t *_looping;

void common_hal_analogbufio_bufferedin_construct(analogbufio_bufferedin_obj_t *self, const mcu_pin_obj_t *pin, uint32_t sample_rate) {
    claim_pin(pin);
    hal_set_role(pin->number, ROLE_ADC);
    self->pin = pin;
    self->sample_rate = sample_rate;
    self->loop_buffer = NULL;
}

bool common_hal_analogbufio_bufferedin_deinited(analogbufio_bufferedin_obj_t *self) {
    return self->pin == NULL;
}

static void stop_loop(analogbufio_bufferedin_obj_t *self) {
    if (_looping == self) {
        _looping = NULL;
        MP_STATE_VM(wasm_analogbufio_looping) = MP_OBJ_NULL;
    }
    self->loop_buffer = NULL;
}

void common_hal_analogbufio_bufferedin_deinit(analogbufio_bufferedin_obj_t *self) {
    if (common_hal_analogbufio_bufferedin_deinited(self)) {
        return;
    }
    stop_loop(self);
    reset_pin_number(self->pin->number);
    self->pin = NULL;
}

// n samples into buffer at index `at`, converted, the first at now + offset_us: one host call, so every sample's
// moment is from one time base (chunks, each timed from the host's clock at its own call, jittered a signal's
// phase where they met).
static void put(analogbufio_bufferedin_obj_t *self, uint8_t *buffer, uint32_t at, uint32_t n, uint8_t bytes,
    int32_t offset_us, bool raw12) {
    uint16_t *levels = bytes == 2 ? (uint16_t *)buffer + at : m_new(uint16_t, n);
    hw_analog_samples(self->pin->number, levels, n, self->sample_rate, offset_us);
    for (uint32_t i = 0; i < n; i++) {
        uint16_t adc = levels[i] >> 4;              // (a 12-bit ADC)
        if (bytes == 1) {
            buffer[at + i] = (uint8_t)(adc >> 4);
        } else {
            levels[i] = raw12 ? adc : (uint16_t)((adc << 4) | (adc >> 8));
        }
    }
    if (bytes != 2) {
        m_del(uint16_t, levels, n);
    }
}

uint32_t common_hal_analogbufio_bufferedin_readinto(analogbufio_bufferedin_obj_t *self, uint8_t *buffer, uint32_t len,
    uint8_t bytes_per_sample, bool loop) {
    uint32_t count = len / bytes_per_sample;
    stop_loop(self);
    if (loop) {
        self->loop_buffer = buffer;
        self->loop_count = count;
        self->loop_bytes = bytes_per_sample;
        self->loop_written = 0;
        self->loop_t0 = port_get_raw_ticks(NULL);
        if (_looping != NULL) {
            stop_loop(_looping);
        }
        _looping = self;
        MP_STATE_VM(wasm_analogbufio_looping) = MP_OBJ_FROM_PTR(self);
        return count;
    }
    put(self, buffer, 0, count, bytes_per_sample, 0, false);
    // As a board's, it takes as long as the samples do (the VM pauses that long once back from here).
    mp_hal_delay_ms((uint64_t)count * 1000 / self->sample_rate);
    return count;
}

// The background task (supervisor/port.c): a looping BufferedIn's samples whose moments have passed.
void wasm_analogbufio_background(void) {
    analogbufio_bufferedin_obj_t *self = _looping;
    if (self == NULL || self->loop_buffer == NULL) {
        return;
    }
    uint64_t now = port_get_raw_ticks(NULL);
    uint64_t due = ((now - self->loop_t0) * self->sample_rate) / 1024 + 1;
    while (self->loop_written < due) {
        uint32_t at = self->loop_written % self->loop_count;
        uint32_t n = self->loop_count - at;
        if (n > due - self->loop_written) {
            n = (uint32_t)(due - self->loop_written);
        }
        // (offset of the first's moment from now, in microseconds: they're in the past or now)
        int64_t first_ms_x1024 = (int64_t)(self->loop_t0 * 1000) + (int64_t)(self->loop_written * 1000 * 1024 / self->sample_rate);
        int32_t offset_us = (int32_t)((first_ms_x1024 - (int64_t)(now * 1000)) * 1000 / 1024);
        put(self, self->loop_buffer, at, n, self->loop_bytes, offset_us, true);
        self->loop_written += n;
    }
}

void wasm_analogbufio_reset(void) {
    if (_looping != NULL) {
        stop_loop(_looping);
    }
}
