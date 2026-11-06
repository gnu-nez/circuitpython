// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/hw_imports.h — the hardware bus between C (the microcontroller) and
// JS (everything outside it).  Each call is synchronous: the JS host runs
// the device model and returns before C continues, so devices see the same
// order of bus traffic and pin changes as on real hardware.
//
//   hw.i2c_transfer  one I2C transaction: START, address, `out_len` bytes
//                    written, then (repeated START) `in_len` bytes read, STOP.
//                    Returns 0, or a negative errno: -MP_ENODEV when no
//                    device acknowledges the address, -MP_EIO on a data NACK.
//                    out_len == in_len == 0 is an address probe.
//   hw.spi_transfer  `len` bytes clocked on the SPI bus whose clock pin is
//                    `bus`.  `out` may be NULL (send `fill` bytes); `in` may
//                    be NULL (discard what comes back).  The JS host delivers
//                    the bytes to whichever device's chip-select pin is low.
//
//   hw.pixels        neopixel_write(): the bytes clocked out on `pin`
//                    (GRB or GRBW per pixel), for the strip model on it.
//   hw.pin_update    called before C reads an input pin, so device models can
//                    bring time-dependent outputs (a BUSY line that drops after
//                    the refresh time) up to date even while C is busy-waiting
//                    and JS gets no frame.
//
// Bus ids are pin numbers (I2C: SCL, SPI: clock), so several buses can
// coexist.  Pin levels are shared through the /hal/gpio slots in port_mem;
// C output changes also reach JS synchronously via ffi.notify.

#pragma once

#include <stdint.h>

__attribute__((import_module("hw"), import_name("i2c_transfer")))
int32_t hw_i2c_transfer(uint32_t bus, uint32_t addr,
    const uint8_t *out, uint32_t out_len, uint8_t *in, uint32_t in_len);

__attribute__((import_module("hw"), import_name("spi_transfer")))
void hw_spi_transfer(uint32_t bus, const uint8_t *out, uint8_t *in,
    uint32_t len, uint32_t fill);

__attribute__((import_module("hw"), import_name("pin_update")))
void hw_pin_update(uint32_t pin);

__attribute__((import_module("hw"), import_name("pixels")))
void hw_pixels(uint32_t pin, const uint8_t *data, uint32_t len);
