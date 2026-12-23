// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// ps2io.Ps2: the bytes a keyboard part sends, and its replies to commands (the host's); with nothing on the pins, a
// command fails as on a board whose clock line nobody pulls low (clear_errors: 0x100).

#include "py/runtime.h"
#include "common-hal/ps2io/Ps2.h"
#include "shared-bindings/ps2io/Ps2.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hw_imports.h"

void common_hal_ps2io_ps2_construct(ps2io_ps2_obj_t *self, const mcu_pin_obj_t *data_pin, const mcu_pin_obj_t *clock_pin) {
    claim_pin(data_pin);
    claim_pin(clock_pin);
    self->data_pin = data_pin;
    self->clock_pin = clock_pin;
    self->errors = 0;
    self->host_id = hw_ps2_open(data_pin->number, clock_pin->number);
}

bool common_hal_ps2io_ps2_deinited(ps2io_ps2_obj_t *self) {
    return self->host_id == 0;
}

void common_hal_ps2io_ps2_deinit(ps2io_ps2_obj_t *self) {
    if (common_hal_ps2io_ps2_deinited(self)) {
        return;
    }
    hw_ps2_close(self->host_id);
    reset_pin_number(self->data_pin->number);
    reset_pin_number(self->clock_pin->number);
    self->host_id = 0;
}

uint16_t common_hal_ps2io_ps2_get_len(ps2io_ps2_obj_t *self) {
    return (uint16_t)hw_ps2_len(self->host_id);
}

int16_t common_hal_ps2io_ps2_popleft(ps2io_ps2_obj_t *self) {
    return (int16_t)hw_ps2_pop(self->host_id);
}

int16_t common_hal_ps2io_ps2_sendcmd(ps2io_ps2_obj_t *self, uint8_t b) {
    int32_t r = hw_ps2_cmd(self->host_id, b);
    if (r < 0) {
        self->errors |= 0x100;          // (clock pin didn't go to LO in time: nothing on the port)
        return -1;
    }
    return (int16_t)r;
}

uint16_t common_hal_ps2io_ps2_clear_errors(ps2io_ps2_obj_t *self) {
    uint16_t e = self->errors;
    self->errors = 0;
    return e;
}
