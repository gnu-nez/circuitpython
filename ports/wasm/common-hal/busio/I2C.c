// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/busio/I2C.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// I2C.c — I2C whose other end is the host's device models.
//
// Each transaction (a write, a read, or a write then a read) goes to the
// host (hw.i2c_transfer, port/hw_imports.h), where the device at that
// address on those pins answers it, or nothing does (js/bus.mjs).

#include "common-hal/busio/I2C.h"
#include "shared-bindings/busio/I2C.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "py/runtime.h"
#include "py/mperrno.h"

#include <fcntl.h>
#include <unistd.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>

#include "port/hw_imports.h"

void common_hal_busio_i2c_construct(busio_i2c_obj_t *self,
    const mcu_pin_obj_t *scl, const mcu_pin_obj_t *sda,
    uint32_t frequency, uint32_t timeout_ms) {
    // One pin can't be both lines: a board's pin functions refuse it ("Invalid pins",
    // ports/raspberrypi/common-hal/busio/I2C.c), and so does the simulator (review finding R45).
    if (scl == sda) {
        raise_ValueError_invalid_pins();
    }
    self->scl = scl;
    self->sda = sda;
    self->frequency = frequency;
    self->has_lock = false;
    self->deinited = false;

    claim_pin_for(scl, self);
    claim_pin_for(sda, self);
    hw_i2c_bus(scl->number, sda->number, frequency);   // for the logic analyzer
}

void common_hal_busio_i2c_deinit(busio_i2c_obj_t *self) {
    if (self->deinited) {
        return;
    }
    self->deinited = true;
    if (self->scl) {
        reset_pin_number(self->scl->number);
    }
    if (self->sda) {
        reset_pin_number(self->sda->number);
    }
    self->scl = NULL;
    self->sda = NULL;
}

bool common_hal_busio_i2c_deinited(busio_i2c_obj_t *self) {
    return self->deinited;
}

void common_hal_busio_i2c_mark_deinit(busio_i2c_obj_t *self) {
    self->deinited = true;
}

bool common_hal_busio_i2c_is_moveable(busio_i2c_obj_t *self) {
    return !common_hal_busio_i2c_deinited(self) && !self->has_lock;
}

// The bus's pins stay claimed; only the object holding them changes.
bool common_hal_busio_i2c_move(busio_i2c_obj_t *self, busio_i2c_obj_t *destination) {
    if (!common_hal_busio_i2c_is_moveable(self)) {
        return false;
    }
    *destination = *self;
    pin_number_set_owner(self->scl->number, destination);
    pin_number_set_owner(self->sda->number, destination);
    common_hal_busio_i2c_mark_deinit(self);
    return true;
}

bool common_hal_busio_i2c_try_lock(busio_i2c_obj_t *self) {
    if (self->has_lock) {
        return false;
    }
    self->has_lock = true;
    return true;
}

bool common_hal_busio_i2c_has_lock(busio_i2c_obj_t *self) {
    return self->has_lock;
}

void common_hal_busio_i2c_unlock(busio_i2c_obj_t *self) {
    self->has_lock = false;
}

// ── Transfers ──
//
// Each transaction goes whole to the JS host (hw.i2c_transfer), which hands
// it to the device model at that address.  Chip behaviour (register
// pointers, auto-increment, read side effects) belongs to the model.

static mp_negative_errno_t _transfer(busio_i2c_obj_t *self, uint16_t addr,
    const uint8_t *out, size_t out_len, uint8_t *in, size_t in_len) {
    int32_t rc = hw_i2c_transfer(self->scl->number, addr, out, out_len, in, in_len);
    return rc < 0 ? (mp_negative_errno_t)rc : 0;
}

bool common_hal_busio_i2c_probe(busio_i2c_obj_t *self, uint8_t addr) {
    return _transfer(self, addr, NULL, 0, NULL, 0) == 0;
}

mp_negative_errno_t common_hal_busio_i2c_write(busio_i2c_obj_t *self,
    uint16_t addr, const uint8_t *data, size_t len) {
    return _transfer(self, addr, data, len, NULL, 0);
}

mp_negative_errno_t common_hal_busio_i2c_read(busio_i2c_obj_t *self,
    uint16_t addr, uint8_t *data, size_t len) {
    return _transfer(self, addr, NULL, 0, data, len);
}

mp_negative_errno_t common_hal_busio_i2c_write_read(busio_i2c_obj_t *self,
    uint16_t addr, uint8_t *out_data, size_t out_len,
    uint8_t *in_data, size_t in_len) {
    return _transfer(self, addr, out_data, out_len, in_data, in_len);
}

