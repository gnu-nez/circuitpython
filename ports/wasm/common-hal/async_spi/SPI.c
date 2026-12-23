// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// async_spi.SPI whose other end is the host's device models, as busio.SPI's is
// (common-hal/busio/SPI.c): each transfer goes to the host (hw.spi_transfer), where
// the device whose chip select is low answers it.  The host answers at once, so a
// transfer is over when it starts: its done flag is set then, and finishing,
// ending or cancelling it has nothing left to do.  The pins follow the RP2040's
// and RP2350's SPI functions, as ports/raspberrypi's async_spi checks them.

#include "shared-bindings/async_spi/SPI.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "py/runtime.h"
#include "port/hw_imports.h"

static void announce(async_spi_spi_obj_t *self) {
    hw_spi_bus(self->clock->number, self->mosi ? (int32_t)self->mosi->number : -1,
        self->miso ? (int32_t)self->miso->number : -1, self->baudrate, self->polarity, self->phase, self->bits);
}

void common_hal_async_spi_spi_construct(async_spi_spi_obj_t *self, const mcu_pin_obj_t *clock,
    const mcu_pin_obj_t *mosi, const mcu_pin_obj_t *miso) {
    self->clock = NULL;
    // SCK on GPIO 2 mod 4, MOSI (TX) on 3 mod 4, MISO (RX) on 0 mod 4, all of one
    // instance (SPI0 or SPI1: the pin's bank of eight).
    int instance = clock->number % 4 == 2 ? (clock->number / 8) % 2 : -1;
    if (mosi != NULL && (mosi->number % 4 != 3 || (mosi->number / 8) % 2 != instance)) {
        instance = -1;
    }
    if (miso != NULL && (miso->number % 4 != 0 || (miso->number / 8) % 2 != instance)) {
        instance = -1;
    }
    if (instance < 0) {
        raise_ValueError_invalid_pins();
    }
    circuitpy_async_lock_init(&self->lock);
    self->baudrate = 250000;
    self->polarity = 0;
    self->phase = 0;
    self->bits = 8;
    claim_pin_for(clock, self);
    self->clock = clock;
    self->mosi = mosi;
    if (mosi != NULL) {
        claim_pin_for(mosi, self);
    }
    self->miso = miso;
    if (miso != NULL) {
        claim_pin_for(miso, self);
    }
    announce(self);
}

bool common_hal_async_spi_spi_deinited(async_spi_spi_obj_t *self) {
    return self->clock == NULL;
}

void common_hal_async_spi_spi_mark_deinit(async_spi_spi_obj_t *self) {
    self->clock = NULL;
}

void common_hal_async_spi_spi_deinit(async_spi_spi_obj_t *self) {
    if (common_hal_async_spi_spi_deinited(self)) {
        return;
    }
    reset_pin_number(self->clock->number);
    if (self->mosi != NULL) {
        reset_pin_number(self->mosi->number);
    }
    if (self->miso != NULL) {
        reset_pin_number(self->miso->number);
    }
    common_hal_async_spi_spi_mark_deinit(self);
}

uint32_t common_hal_async_spi_spi_get_frequency(async_spi_spi_obj_t *self) {
    return self->baudrate;
}

circuitpy_async_lock_obj_t *common_hal_async_spi_spi_get_lock(async_spi_spi_obj_t *self) {
    return &self->lock;
}

uint8_t common_hal_async_spi_spi_get_polarity(async_spi_spi_obj_t *self) {
    return self->polarity;
}

uint8_t common_hal_async_spi_spi_get_phase(async_spi_spi_obj_t *self) {
    return self->phase;
}

void common_hal_async_spi_spi_configure(async_spi_spi_obj_t *self, uint32_t baudrate,
    uint8_t polarity, uint8_t phase, uint8_t bits) {
    self->baudrate = baudrate;
    self->polarity = polarity;
    self->phase = phase;
    self->bits = bits;
    announce(self);
}

static void *transfer(async_spi_spi_obj_t *self, const uint8_t *data_out, uint8_t *data_in, size_t len,
    uint8_t write_value, circuitpy_async_flag_t *done) {
    CIRCUITPY_ASYNC_FLAG_INIT(done);
    if (len != 0) {
        hw_spi_transfer(self->clock->number, data_out, data_in, len, write_value);
    }
    CIRCUITPY_ASYNC_FLAG_SET(done);
    return NULL;
}

void *common_hal_async_spi_spi_write_start(async_spi_spi_obj_t *self, const uint8_t *data,
    size_t len, circuitpy_async_flag_t *done) {
    return transfer(self, data, NULL, len, 0, done);
}

void *common_hal_async_spi_spi_readinto_start(async_spi_spi_obj_t *self, uint8_t *data,
    size_t len, uint8_t write_value, circuitpy_async_flag_t *done) {
    return transfer(self, NULL, data, len, write_value, done);
}

void *common_hal_async_spi_spi_write_readinto_start(async_spi_spi_obj_t *self,
    const uint8_t *data_out, uint8_t *data_in, size_t len, circuitpy_async_flag_t *done) {
    return transfer(self, data_out, data_in, len, 0, done);
}

bool common_hal_async_spi_spi_transfer_finish(async_spi_spi_obj_t *self, void *context,
    circuitpy_async_flag_t *done) {
    return true;
}

mp_obj_t common_hal_async_spi_spi_transfer_end(async_spi_spi_obj_t *self, void *context,
    circuitpy_async_flag_t *done) {
    return mp_const_none;
}

void common_hal_async_spi_spi_transfer_cancel(async_spi_spi_obj_t *self, void *context,
    circuitpy_async_flag_t *done) {
}
