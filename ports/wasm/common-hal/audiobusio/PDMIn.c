// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#include <string.h>
#include "py/runtime.h"
#include "common-hal/audiobusio/PDMIn.h"
#include "shared-bindings/audiobusio/PDMIn.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hw_imports.h"

void common_hal_audiobusio_pdmin_construct(audiobusio_pdmin_obj_t *self, const mcu_pin_obj_t *clock_pin, const mcu_pin_obj_t *data_pin,
    uint32_t sample_rate, uint8_t bit_depth, bool mono, uint8_t oversample) {
    (void)mono; (void)oversample;
    self->clock_pin = clock_pin;
    self->data_pin = data_pin;
    claim_pin(clock_pin);
    claim_pin(data_pin);
    self->sample_rate = sample_rate;
    self->bit_depth = bit_depth;
}

bool common_hal_audiobusio_pdmin_deinited(audiobusio_pdmin_obj_t *self) {
    return self->clock_pin == NULL;
}

void common_hal_audiobusio_pdmin_deinit(audiobusio_pdmin_obj_t *self) {
    if (common_hal_audiobusio_pdmin_deinited(self)) {
        return;
    }
    reset_pin_number(self->clock_pin->number);
    reset_pin_number(self->data_pin->number);
    self->clock_pin = NULL;
    self->data_pin = NULL;
}

uint32_t common_hal_audiobusio_pdmin_record_to_buffer(audiobusio_pdmin_obj_t *self, uint16_t *buffer, uint32_t length) {
    // A board's PDM input clocks in every sample: what the microphone gives, then silence (a microphone that says
    // nothing, or none wired), so all of length are recorded.
    int32_t n = hw_audio_record((uint8_t *)buffer, length, self->sample_rate, self->bit_depth);
    uint32_t got = n < 0 ? 0 : (uint32_t)n;
    if (got < length) {
        if (self->bit_depth == 8) {
            memset((uint8_t *)buffer + got, 0x80, length - got);
        } else {
            for (uint32_t i = got; i < length; i++) {
                buffer[i] = 0x8000;     // (PDMIn's 16-bit samples are unsigned: silence is the middle)
            }
        }
    }
    return length;
}

uint8_t common_hal_audiobusio_pdmin_get_bit_depth(audiobusio_pdmin_obj_t *self) {
    return self->bit_depth;
}

uint32_t common_hal_audiobusio_pdmin_get_sample_rate(audiobusio_pdmin_obj_t *self) {
    return self->sample_rate;
}
