// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/busio/I2C.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// I2C.c — Virtual I2C backed by MEMFS register files.
//
// Each I2C device is a file at /hal/i2c/dev/{addr_dec}.
// The file is the device's register space. A write of [reg, data...]
// seeks to `reg` and writes `data`. A read reads from the current
// file position. write_read does both in sequence.
//
// To simulate a BMP280 at address 0x76:
//   echo -n '\x58' | dd of=/hal/i2c/dev/118 bs=1 seek=208  # chip ID at 0xD0
//   # Now i2c.readfrom_mem(0x76, 0xD0, 1) returns b'\x58'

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
    self->scl = scl;
    self->sda = sda;
    self->frequency = frequency;
    self->has_lock = false;
    self->deinited = false;

    claim_pin(scl);
    claim_pin(sda);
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

void common_hal_busio_i2c_never_reset(busio_i2c_obj_t *self) {
    if (self->scl) {
        never_reset_pin_number(self->scl->number);
    }
    if (self->sda) {
        never_reset_pin_number(self->sda->number);
    }
}
