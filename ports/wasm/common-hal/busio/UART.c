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
// A read that comes up short waits for the rest, up to the UART's timeout from
// the last byte, as on a board, where the host can let the devices run on
// meanwhile (JSPI); elsewhere it returns at once with what has arrived, and
// the console says so once a run.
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
#include "port/budget.h"
#include "py/mphal.h"
#include "supervisor/shared/tick.h"

extern int32_t wasm_suspend(uint32_t ms);       // port/vm_abort.c: 1 if the whole stack was suspended (JSPI)

static bool _port_used[UART_MAX_PORTS];
static bool _port_never_reset[UART_MAX_PORTS];
static bool _no_wait_noted;                     // the console has said, this run, that reads don't wait here

// The end of a run (port/port_step.c): the UARTs a program left open are closed, as a board's
// reset_port does, so their port numbers and the host's side of them don't pile up from run to
// run.  One marked never-reset stays.
void wasm_uart_reset(void) {
    _no_wait_noted = false;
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
    if (self->rx == NULL) {             // as the other ports say it (review finding R45)
        mp_raise_ValueError_varg(MP_ERROR_TEXT("No %q pin"), MP_QSTR_rx);
    }
    size_t total = 0;
    // The timeout runs from the start and again from each byte received, as on the other
    // ports (ports/raspberrypi/common-hal/busio/UART.c).
    uint64_t since = supervisor_ticks_ms64();
    for (;;) {
        int32_t n = hw_uart_read(self->port_id, data + total, len - total);
        if (n > 0) {
            total += (size_t)n;
            since = supervisor_ticks_ms64();
        }
        if (total >= len || self->timeout_ms == 0 || supervisor_ticks_ms64() - since >= self->timeout_ms) {
            break;
        }
        // Wait a frame for more.  The whole stack is suspended, so the devices run on and can
        // send (js/jspi.mjs).  A host that can't suspend would only hold the page here, with
        // nothing able to arrive: the read returns with what it has, as it always did, and the
        // console says so (once a run), since a board would have waited.
        if (!wasm_suspend(1)) {
            if (!_no_wait_noted) {
                _no_wait_noted = true;
                mp_printf(&mp_plat_print, "\n[sim] UART: a read found fewer bytes waiting than it asked for. A board waits for "
                    "the rest, up to the UART's timeout (%d ms); here the read returns at once with what there is, "
                    "because this host can't pause a program at that point (it takes JSPI: Chrome or Edge 137 "
                    "or newer, Node 25 or newer).\n", (int)self->timeout_ms);
            }
            break;
        }
        budget_frame_start();
        RUN_BACKGROUND_TASKS;
        if (mp_hal_is_interrupted()) {      // Ctrl-C ends the wait, as on a board
            break;
        }
    }
    if (total == 0) {
        // Nothing arrived: an error, as the other ports report it (read() then gives None).
        // Returning 0 with the error set made the stream layer, which had asked again for
        // the rest of a short read, throw away the bytes it already had.
        *errcode = MP_EAGAIN;
        return MP_STREAM_ERROR;
    }
    return total;
}

size_t common_hal_busio_uart_write(busio_uart_obj_t *self,
    const uint8_t *data, size_t len, int *errcode) {
    if (self->tx == NULL) {             // as the other ports say it (review finding R45)
        mp_raise_ValueError_varg(MP_ERROR_TEXT("No %q pin"), MP_QSTR_tx);
    }
    return (size_t)hw_uart_write(self->port_id, data, len);
}

uint32_t common_hal_busio_uart_get_baudrate(busio_uart_obj_t *self) {
    return self->baudrate;
}

void common_hal_busio_uart_set_baudrate(busio_uart_obj_t *self, uint32_t baudrate) {
    self->baudrate = baudrate;
    // The host's side takes it too: the devices on the UART, and the logic analyzer, which draws
    // and decodes the bytes written from now on at this rate (review finding R46).
    hw_uart_baudrate(self->port_id, baudrate);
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
