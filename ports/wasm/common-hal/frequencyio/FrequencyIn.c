// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#include "py/runtime.h"
#include "common-hal/frequencyio/FrequencyIn.h"
#include "shared-bindings/frequencyio/FrequencyIn.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
#include "port/hw_imports.h"

void common_hal_frequencyio_frequencyin_construct(frequencyio_frequencyin_obj_t *self, const mcu_pin_obj_t *pin, const uint16_t capture_period) {
    common_hal_digitalio_digitalinout_construct(&self->io, pin);     // (claims the pin)
    common_hal_digitalio_digitalinout_switch_to_input(&self->io, PULL_NONE);
    self->capture_period = capture_period;
    self->paused = false;
}

bool common_hal_frequencyio_frequencyin_deinited(frequencyio_frequencyin_obj_t *self) {
    return common_hal_digitalio_digitalinout_deinited(&self->io);
}

void common_hal_frequencyio_frequencyin_deinit(frequencyio_frequencyin_obj_t *self) {
    if (common_hal_frequencyio_frequencyin_deinited(self)) {
        return;
    }
    common_hal_digitalio_digitalinout_deinit(&self->io);
}

uint32_t common_hal_frequencyio_frequencyin_get_item(frequencyio_frequencyin_obj_t *self) {
    if (self->paused) {
        return 0;
    }
    return hw_frequency_in(self->io.pin->number, self->capture_period);
}

void common_hal_frequencyio_frequencyin_pause(frequencyio_frequencyin_obj_t *self) {
    self->paused = true;
}

void common_hal_frequencyio_frequencyin_resume(frequencyio_frequencyin_obj_t *self) {
    self->paused = false;
}

void common_hal_frequencyio_frequencyin_clear(frequencyio_frequencyin_obj_t *self) {
    // (A board's clears its capture; the host's measure is of the moment.)
}

uint16_t common_hal_frequencyio_frequencyin_get_capture_period(frequencyio_frequencyin_obj_t *self) {
    return self->capture_period;
}

void common_hal_frequencyio_frequencyin_set_capture_period(frequencyio_frequencyin_obj_t *self, uint16_t capture_period) {
    self->capture_period = capture_period;
}
