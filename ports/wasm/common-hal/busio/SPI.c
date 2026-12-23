// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/busio/SPI.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// SPI.c — SPI whose other end is the host's device models.
//
// Each transfer goes to the host (hw.spi_transfer, port/hw_imports.h), where
// the device whose chip select is low answers it (js/bus.mjs).

#include "common-hal/busio/SPI.h"
#include "shared-bindings/busio/SPI.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "py/runtime.h"

#include <fcntl.h>
#include <unistd.h>
#include <string.h>
#include <sys/stat.h>

#include "port/hw_imports.h"

// For the logic analyzer (js/analyzer): the bus's pins and settings.
static void spi_announce(busio_spi_obj_t *self) {
    hw_spi_bus(self->clock->number, self->mosi ? (int32_t)self->mosi->number : -1,
        self->miso ? (int32_t)self->miso->number : -1, self->baudrate, self->polarity, self->phase, self->bits);
}

void common_hal_busio_spi_construct(busio_spi_obj_t *self,
    const mcu_pin_obj_t *clock, const mcu_pin_obj_t *mosi,
    const mcu_pin_obj_t *miso, bool half_duplex) {
    // Each line its own pin, as a board's pin functions require ("Invalid pins",
    // ports/raspberrypi/common-hal/busio/SPI.c; review finding R45).
    if (clock == mosi || clock == miso || (mosi != NULL && mosi == miso)) {
        raise_ValueError_invalid_pins();
    }
    self->clock = clock;
    self->mosi = mosi;
    self->miso = miso;
    self->baudrate = 1000000;
    self->polarity = 0;
    self->phase = 0;
    self->bits = 8;
    self->has_lock = false;
    self->deinited = false;

    claim_pin_for(clock, self);
    if (mosi) claim_pin_for(mosi, self);
    if (miso) claim_pin_for(miso, self);
    spi_announce(self);
}

void common_hal_busio_spi_deinit(busio_spi_obj_t *self) {
    if (self->deinited) return;
    self->deinited = true;
    if (self->clock) reset_pin_number(self->clock->number);
    if (self->mosi) reset_pin_number(self->mosi->number);
    if (self->miso) reset_pin_number(self->miso->number);
    self->clock = NULL;
    self->mosi = NULL;
    self->miso = NULL;
}

bool common_hal_busio_spi_deinited(busio_spi_obj_t *self) {
    return self->deinited;
}

void common_hal_busio_spi_mark_deinit(busio_spi_obj_t *self) {
    self->deinited = true;
}

bool common_hal_busio_spi_is_moveable(busio_spi_obj_t *self) {
    return !common_hal_busio_spi_deinited(self) && !self->has_lock;
}

// The bus's pins stay claimed; only the object holding them changes.
bool common_hal_busio_spi_move(busio_spi_obj_t *self, busio_spi_obj_t *destination) {
    if (!common_hal_busio_spi_is_moveable(self)) {
        return false;
    }
    *destination = *self;
    pin_number_set_owner(self->clock->number, destination);
    if (self->mosi) pin_number_set_owner(self->mosi->number, destination);
    if (self->miso) pin_number_set_owner(self->miso->number, destination);
    common_hal_busio_spi_mark_deinit(self);
    return true;
}

bool common_hal_busio_spi_configure(busio_spi_obj_t *self,
    uint32_t baudrate, uint8_t polarity, uint8_t phase, uint8_t bits) {
    self->baudrate = baudrate;
    self->polarity = polarity;
    self->phase = phase;
    self->bits = bits;
    spi_announce(self);
    return true;
}

bool common_hal_busio_spi_try_lock(busio_spi_obj_t *self) {
    if (self->has_lock) return false;
    self->has_lock = true;
    return true;
}

bool common_hal_busio_spi_has_lock(busio_spi_obj_t *self) {
    return self->has_lock;
}

void common_hal_busio_spi_unlock(busio_spi_obj_t *self) {
    self->has_lock = false;
}

// ── Transfers ──
//
// Bytes go to the JS host (hw.spi_transfer), which delivers them to the
// device whose chip-select pin is low; the device sees the other pins it
// cares about (D/C, BUSY, ...) through the shared pin slots.

bool common_hal_busio_spi_write(busio_spi_obj_t *self,
    const uint8_t *data, size_t len) {
    hw_spi_transfer(self->clock->number, data, NULL, len, 0);
    return true;
}

bool common_hal_busio_spi_read(busio_spi_obj_t *self,
    uint8_t *data, size_t len, uint8_t write_value) {
    hw_spi_transfer(self->clock->number, NULL, data, len, write_value);
    return true;
}

bool common_hal_busio_spi_transfer(busio_spi_obj_t *self,
    const uint8_t *data_out, uint8_t *data_in, size_t len) {
    hw_spi_transfer(self->clock->number, data_out, data_in, len, 0);
    return true;
}

uint32_t common_hal_busio_spi_get_frequency(busio_spi_obj_t *self) {
    return self->baudrate;
}

uint8_t common_hal_busio_spi_get_phase(busio_spi_obj_t *self) {
    return self->phase;
}

uint8_t common_hal_busio_spi_get_polarity(busio_spi_obj_t *self) {
    return self->polarity;
}

