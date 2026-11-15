// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/busio/UART.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// UART.c — a UART whose other end is the devices on its pins (js/bus.mjs's
// uart_* imports): what the program writes goes to the device on TX (the
// AirLift's ESP32, for one), and what a device sends to the RX pin is read.
// Reads return what has arrived (as before: no waiting for more).
//
// Up to 8 at once; a deinited UART's port number is used again.

#include "common-hal/busio/UART.h"
#include "shared-bindings/busio/UART.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "py/runtime.h"
#include "py/mperrno.h"
#include "py/stream.h"

#include <fcntl.h>
#include <unistd.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>

#define UART_MAX_PORTS 8

#include "port/hw_imports.h"

static bool _port_used[UART_MAX_PORTS];
static bool _port_never_reset[UART_MAX_PORTS];

// The end of a run (port/port_step.c): the UARTs a program left open are closed, as a board's
// reset_port does, so their port numbers and the host's side of them don't pile up from run to
// run.  One marked never-reset stays.
void wasm_uart_reset(void) {
    for (uint8_t port = 0; port < UART_MAX_PORTS; port++) {
        if (_port_used[port] && !_port_never_reset[port]) {
            hw_uart_close(port);
            _port_used[port] = false;
        }
    }
}

void common_hal_busio_uart_construct(busio_uart_obj_t *self,
    const mcu_pin_obj_t *tx, const mcu_pin_obj_t *rx,
    const mcu_pin_obj_t *rts, const mcu_pin_obj_t *cts,
    const mcu_pin_obj_t *rs485_dir, bool rs485_invert,
    uint32_t baudrate, uint8_t bits, busio_uart_parity_t parity, uint8_t stop,
    mp_float_t timeout, uint16_t receiver_buffer_size, byte *receiver_buffer,
    bool sigint_enabled) {

    uint8_t port = 0;
    while (port < UART_MAX_PORTS && _port_used[port]) {
        port++;
    }
    if (port >= UART_MAX_PORTS) {
        mp_raise_RuntimeError(MP_ERROR_TEXT("All UART ports in use"));
    }
    _port_used[port] = true;
    _port_never_reset[port] = false;

    self->tx = tx;
    self->rx = rx;
    self->baudrate = baudrate;
    self->timeout_ms = (uint32_t)(timeout * 1000);
    self->port_id = port;
    self->has_lock = false;
    self->deinited = false;

    if (tx) claim_pin(tx);
    if (rx) claim_pin(rx);
    // rts, cts, rs485_dir ignored — no flow control in simulation
    hw_uart_open(port, tx ? tx->number : 255, rx ? rx->number : 255, baudrate);
}

void common_hal_busio_uart_deinit(busio_uart_obj_t *self) {
    if (self->deinited) return;
    self->deinited = true;
    // An object whose constructor raised (no free port) is all zeros: it has no pins and no
    // port of its own, so its finaliser mustn't close port 0, which is another UART's.
    if (self->tx == NULL && self->rx == NULL) {
        return;
    }
    hw_uart_close(self->port_id);
    if (self->port_id < UART_MAX_PORTS) {
        _port_used[self->port_id] = false;
        _port_never_reset[self->port_id] = false;
    }
    if (self->tx) reset_pin_number(self->tx->number);
    if (self->rx) reset_pin_number(self->rx->number);
    self->tx = NULL;
    self->rx = NULL;
}

bool common_hal_busio_uart_deinited(busio_uart_obj_t *self) {
    return self->deinited;
}

size_t common_hal_busio_uart_read(busio_uart_obj_t *self,
    uint8_t *data, size_t len, int *errcode) {
    int32_t n = hw_uart_read(self->port_id, data, len);
    if (n <= 0) {
        // Nothing waiting: an error, as the other ports report it (read() then gives None).
        // Returning 0 with the error set made the stream layer, which had asked again for
        // the rest of a short read, throw away the bytes it already had.
        *errcode = MP_EAGAIN;
        return MP_STREAM_ERROR;
    }
    return (size_t)n;
}

size_t common_hal_busio_uart_write(busio_uart_obj_t *self,
    const uint8_t *data, size_t len, int *errcode) {
    return (size_t)hw_uart_write(self->port_id, data, len);
}

uint32_t common_hal_busio_uart_get_baudrate(busio_uart_obj_t *self) {
    return self->baudrate;
}

void common_hal_busio_uart_set_baudrate(busio_uart_obj_t *self, uint32_t baudrate) {
    self->baudrate = baudrate;
}

mp_float_t common_hal_busio_uart_get_timeout(busio_uart_obj_t *self) {
    return (mp_float_t)self->timeout_ms / 1000.0f;
}

void common_hal_busio_uart_set_timeout(busio_uart_obj_t *self, mp_float_t timeout) {
    self->timeout_ms = (uint32_t)(timeout * 1000);
}

uint32_t common_hal_busio_uart_rx_characters_available(busio_uart_obj_t *self) {
    int32_t n = hw_uart_available(self->port_id);
    return n > 0 ? (uint32_t)n : 0;
}

void common_hal_busio_uart_clear_rx_buffer(busio_uart_obj_t *self) {
    uint8_t sink[64];
    while (hw_uart_read(self->port_id, sink, sizeof(sink)) > 0) {
    }
}

bool common_hal_busio_uart_ready_to_tx(busio_uart_obj_t *self) {
    return true;  // always ready — file I/O doesn't block
}

void common_hal_busio_uart_never_reset(busio_uart_obj_t *self) {
    if (self->port_id < UART_MAX_PORTS) {
        _port_never_reset[self->port_id] = true;
    }
    if (self->tx) never_reset_pin_number(self->tx->number);
    if (self->rx) never_reset_pin_number(self->rx->number);
}
