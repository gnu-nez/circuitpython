// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// imagecapture.ParallelImageCapture, as the RP2's (ports/raspberrypi/common-hal/imagecapture/ParallelImageCapture.c):
// the data pins sequential (its "Pins must be sequential"), the data, clock, VSYNC and HREF pins claimed (as its PIO
// state machine claims them), a single capture filling the buffer from the camera on those data pins (js/bus.mjs:
// camera_capture, the frame it clocks out now).  Continuous capture: the RP2 hasn't it, CircuitPython's own weak
// defaults raise (shared-module/imagecapture).  With no camera on the pins a board's capture would wait for a pixel
// clock for ever; the simulator fills the buffer with zeros instead.
#include "py/runtime.h"
#include "shared-bindings/imagecapture/ParallelImageCapture.h"
#include "common-hal/imagecapture/ParallelImageCapture.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hw_imports.h"

void common_hal_imagecapture_parallelimagecapture_construct(imagecapture_parallelimagecapture_obj_t *self,
    const mcu_pin_obj_t **data_pins, uint8_t data_count, const mcu_pin_obj_t *data_clock,
    const mcu_pin_obj_t *vertical_sync, const mcu_pin_obj_t *horizontal_reference) {
    // Deinitialised until it's made, as the RP2's: its finaliser then does nothing if this raises.
    self->deinited = true;
    for (int i = 1; i < data_count; i++) {
        if (common_hal_mcu_pin_number(data_pins[i]) - common_hal_mcu_pin_number(data_pins[0]) != i) {
            mp_raise_RuntimeError(MP_ERROR_TEXT("Pins must be sequential"));
        }
    }
    for (int i = 0; i < data_count; i++) {
        claim_pin(data_pins[i]);
    }
    claim_pin(data_clock);
    if (vertical_sync) {
        claim_pin(vertical_sync);
    }
    if (horizontal_reference) {
        claim_pin(horizontal_reference);
    }
    self->data0 = common_hal_mcu_pin_number(data_pins[0]);
    self->data_count = data_count;
    self->clock = data_clock;
    self->vsync = vertical_sync;
    self->href = horizontal_reference;
    self->deinited = false;
}

bool common_hal_imagecapture_parallelimagecapture_deinited(imagecapture_parallelimagecapture_obj_t *self) {
    return self->deinited;
}

void common_hal_imagecapture_parallelimagecapture_deinit(imagecapture_parallelimagecapture_obj_t *self) {
    if (self->deinited) {
        return;
    }
    for (int i = 0; i < self->data_count; i++) {
        reset_pin_number(self->data0 + i);
    }
    reset_pin_number(self->clock->number);
    if (self->vsync) {
        reset_pin_number(self->vsync->number);
    }
    if (self->href) {
        reset_pin_number(self->href->number);
    }
    self->deinited = true;
}

void common_hal_imagecapture_parallelimagecapture_singleshot_capture(imagecapture_parallelimagecapture_obj_t *self, mp_obj_t buffer) {
    mp_buffer_info_t bufinfo;
    mp_get_buffer_raise(buffer, &bufinfo, MP_BUFFER_RW);
    hw_camera_capture(self->data0, self->data_count, bufinfo.buf, bufinfo.len);
}
