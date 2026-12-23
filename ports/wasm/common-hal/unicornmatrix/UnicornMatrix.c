// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
//
// SPDX-License-Identifier: MIT

// unicornmatrix in the simulator: the bitstream goes to the host as an rp2pio
// state machine would stream it (hw.pio: the program, its pins, and the
// looping buffer read in place with 32-bit transfers), so the same matrix
// model (js/devices/galactic_unicorn.mjs) shows it.  The driver chips' set-up
// isn't modelled.

#include <stdio.h>
#include <string.h>

#include "py/runtime.h"
#include "port/hw_imports.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "shared-bindings/unicornmatrix/UnicornMatrix.h"

static uint32_t next_sm = 1000;             // apart from the rp2pio stand-in's ids

static void for_each_pin(unicornmatrix_unicornmatrix_obj_t *self, void (*f)(uint8_t, const void *)) {
    uint8_t c = self->column_clock->number, d = self->column_data->number, r = self->row_bit_0->number;
    uint8_t pins[] = { c, d, (uint8_t)(d + 1), (uint8_t)(d + 2), r, (uint8_t)(r + 1), (uint8_t)(r + 2), (uint8_t)(r + 3) };
    for (size_t i = 0; i < MP_ARRAY_SIZE(pins); i++) {
        f(pins[i], self);
    }
}

static void reset_pin(uint8_t pin, const void *owner) {
    (void)owner;
    reset_pin_number(pin);
}

void common_hal_unicornmatrix_unicornmatrix_start(unicornmatrix_unicornmatrix_obj_t *self) {
    for_each_pin(self, claim_pin_number_for);      // (the matrix's: kept while it outlives the VM, as a kept display)
    self->port.sm = next_sm++;
    char cfg[200];
    int n = snprintf(cfg, sizeof(cfg),
        "{\"frequency\":125000000,\"pins\":{\"out\":[%d,4],\"set\":[%d,3],\"sideset\":[%d,1]},"
        "\"auto_pull\":true,\"pull_threshold\":32,\"out_shift_right\":true,\"sideset_enable\":true,\"wrap_target\":0,\"wrap\":24}",
        self->row_bit_0->number, self->column_data->number, self->column_clock->number);
    size_t len;
    const uint16_t *program = unicornmatrix_program(self, &len);
    hw_pio(0, self->port.sm, (const uint8_t *)program, len * 2, cfg, n);
    hw_pio(2, self->port.sm, self->bits, self->bits_len, "4", 1);
}

void common_hal_unicornmatrix_unicornmatrix_stop(unicornmatrix_unicornmatrix_obj_t *self) {
    hw_pio(4, self->port.sm, NULL, 0, NULL, 0);
    for_each_pin(self, reset_pin);
}
