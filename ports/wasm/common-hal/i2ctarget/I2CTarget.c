// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// i2ctarget.I2CTarget: a controller part's transfers (a write phase, then a repeated start into a read phase) played
// to the board by the host, a byte at a time, as the RP2 port's peripheral gives them.

#include "py/runtime.h"
#include "common-hal/i2ctarget/I2CTarget.h"
#include "shared-bindings/i2ctarget/I2CTarget.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hw_imports.h"
#include "port/budget.h"

extern int32_t wasm_suspend(uint32_t ms);      // (port/vm_abort.c: JSPI, where the host has it)

void common_hal_i2ctarget_i2c_target_construct(i2ctarget_i2c_target_obj_t *self,
    const mcu_pin_obj_t *scl, const mcu_pin_obj_t *sda, uint8_t *addresses, unsigned int num_addresses, bool smbus) {
    (void)smbus;
    uint16_t addrs[16];
    unsigned int n = num_addresses > 16 ? 16 : num_addresses;
    for (unsigned int i = 0; i < n; i++) {
        addrs[i] = addresses[i];
    }
    claim_pin(scl);
    claim_pin(sda);
    self->scl = scl;
    self->sda = sda;
    self->host_id = hw_i2c_target_open(scl->number, sda->number, addrs, n);
}

bool common_hal_i2ctarget_i2c_target_deinited(i2ctarget_i2c_target_obj_t *self) {
    return self->host_id == 0;
}

void common_hal_i2ctarget_i2c_target_deinit(i2ctarget_i2c_target_obj_t *self) {
    if (common_hal_i2ctarget_i2c_target_deinited(self)) {
        return;
    }
    hw_i2c_target_close(self->host_id);
    reset_pin_number(self->scl->number);
    reset_pin_number(self->sda->number);
    self->host_id = 0;
}

int common_hal_i2ctarget_i2c_target_is_addressed(i2ctarget_i2c_target_obj_t *self, uint8_t *address, bool *is_read, bool *is_restart) {
    uint32_t got[3];
    if (!hw_i2c_target_addressed(self->host_id, got)) {
        // CircuitPython's request() polls here in a C loop (mp_hal_delay_us between), which never returns to the
        // host: on a host that can suspend the whole stack (JSPI), a frame goes by once the frame's budget is
        // spent, so the page runs (and a controller part can send) while a program waits for a request.
        if (budget_soft_expired() && wasm_suspend(0)) {
            budget_frame_start();
        }
        return 0;
    }
    *address = (uint8_t)got[0];
    *is_read = got[1] != 0;
    *is_restart = got[2] != 0;
    return 1;
}

int common_hal_i2ctarget_i2c_target_read_byte(i2ctarget_i2c_target_obj_t *self, uint8_t *data) {
    int32_t b = hw_i2c_target_read(self->host_id);
    if (b < 0) {
        return 0;               // (the write phase is over: a repeated start or a stop)
    }
    *data = (uint8_t)b;
    return 1;
}

int common_hal_i2ctarget_i2c_target_write_byte(i2ctarget_i2c_target_obj_t *self, uint8_t data) {
    return hw_i2c_target_write(self->host_id, data) ? 1 : 0;
}

void common_hal_i2ctarget_i2c_target_ack(i2ctarget_i2c_target_obj_t *self, bool ack) {
    hw_i2c_target_ack(self->host_id, ack);
}

void common_hal_i2ctarget_i2c_target_close(i2ctarget_i2c_target_obj_t *self) {
    hw_i2c_target_done(self->host_id);
}
