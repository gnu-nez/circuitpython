// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/chassis/serial.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/serial.c — Serial ring buffer read/write helpers.
//
// Operates on the serial_ring_t buffers in port_mem.  These are
// MEMFS-backed: same bytes visible to C (via pointer) and JS (via
// memfs reads).
//
// Design refs:
//   design/behavior/02-serial-and-stack.md  (serial architecture)

#include "port/serial.h"
#include "port/port_memory.h"
#include <string.h>

#define RING_DATA_SIZE (PORT_SERIAL_BUF_SIZE - 8)

// ── TX — C writes, JS reads ──
//
// JS drains the ring once per frame, so a program that prints more than
// the ring holds within one frame used to lose the rest.  Overflow now goes
// to a spill buffer that is moved into the ring at the start and end of
// every frame (serial_tx_flush_pending), keeping the byte order.  The spill
// is bounded so a runaway print loop can't exhaust memory; past the bound,
// output is dropped and a marker says so.

#include <stdlib.h>

#define TX_SPILL_MAX (4 * 1024 * 1024)   // (was 256 KiB: CircuitPython's synthio tests print half a megabyte from
                                         // nested calls, where the VM can't pause without JSPI, so backpressure can't act)
// Backpressure, as a board's serial (whose print waits for USB to take the bytes): past TX_BACKPRESSURE in the
// spill, the frame's budget expires, so the program pauses at its next loop or call (the VM's hooks) and the
// host reads; under half of it, the frame's budget is back.  A long print loop then runs at the host's pace and
// loses nothing.  (Only where the VM can pause: on its main chain, or anywhere with JSPI; inside nested calls
// without JSPI the spill holds the output, up to TX_SPILL_MAX.)
#define TX_BACKPRESSURE (64 * 1024)
#include "port/budget.h"
static bool tx_backpressure;
static const char tx_dropped_marker[] = "\r\n[serial output dropped: printing faster than the host reads]\r\n";

static uint8_t *tx_spill;
static size_t tx_spill_len;
static size_t tx_spill_cap;
static bool tx_spill_dropping;

static size_t ring_put(const uint8_t *data, size_t len) {
    serial_ring_t *tx = &port_mem.serial_tx;
    size_t written = 0;
    while (written < len) {
        uint32_t next_head = (tx->write_head + 1) % RING_DATA_SIZE;
        if (next_head == tx->read_head) {
            break;  // ring full
        }
        tx->data[tx->write_head] = data[written];
        tx->write_head = next_head;
        written++;
    }
    return written;
}

static void spill_append(const uint8_t *data, size_t len) {
    if (tx_spill_dropping) {
        return;
    }
    if (tx_spill_len + len > TX_SPILL_MAX) {
        data = (const uint8_t *)tx_dropped_marker;
        len = sizeof(tx_dropped_marker) - 1;
        tx_spill_dropping = true;
    }
    if (tx_spill_len + len > tx_spill_cap) {
        size_t cap = tx_spill_cap ? tx_spill_cap : 4096;
        while (cap < tx_spill_len + len) {
            cap *= 2;
        }
        uint8_t *grown = realloc(tx_spill, cap);
        if (grown == NULL) {
            tx_spill_dropping = true;
            return;
        }
        tx_spill = grown;
        tx_spill_cap = cap;
    }
    memcpy(tx_spill + tx_spill_len, data, len);
    tx_spill_len += len;
    if (!tx_backpressure && tx_spill_len > TX_BACKPRESSURE) {
        tx_backpressure = true;
        budget_set_deadline(1);         // (1 us: spent; 0 would be the default)
    }
}

size_t serial_tx_write(const uint8_t *data, size_t len) {
    size_t written = tx_spill_len == 0 ? ring_put(data, len) : 0;
    if (written < len) {
        spill_append(data + written, len - written);
    }
    return len;     // everything was accepted (ring or spill)
}

bool serial_tx_spill_pending(void) {
    return tx_spill_len > 0;
}

void serial_tx_flush_pending(void) {
    if (tx_spill_len == 0) {
        return;
    }
    size_t moved = ring_put(tx_spill, tx_spill_len);
    memmove(tx_spill, tx_spill + moved, tx_spill_len - moved);
    tx_spill_len -= moved;
    if (tx_spill_len == 0) {
        tx_spill_dropping = false;
    }
    if (tx_backpressure && tx_spill_len < TX_BACKPRESSURE / 2) {
        tx_backpressure = false;
        budget_set_deadline(0);         // the frame's budget again
    }
}

bool serial_tx_pending(void) {
    return tx_spill_len > 0;
}

// ── RX — JS writes, C reads ──

size_t serial_rx_read(uint8_t *buf, size_t max_len) {
    serial_ring_t *rx = &port_mem.serial_rx;
    size_t read_count = 0;

    while (read_count < max_len && rx->read_head != rx->write_head) {
        buf[read_count] = rx->data[rx->read_head];
        rx->read_head = (rx->read_head + 1) % RING_DATA_SIZE;
        read_count++;
    }

    return read_count;
}

// Push bytes into the RX ring from the C side.
// Used by cp_serial_push() WASM export — JS calls this to deliver
// keystrokes.  Same ring that JS could write to directly via port_mem.
size_t serial_rx_write(const uint8_t *data, size_t len) {
    serial_ring_t *rx = &port_mem.serial_rx;
    size_t written = 0;

    while (written < len) {
        uint32_t next_head = (rx->write_head + 1) % RING_DATA_SIZE;
        if (next_head == rx->read_head) {
            break;  // ring full
        }
        rx->data[rx->write_head] = data[written];
        rx->write_head = next_head;
        written++;
    }

    return written;
}

// The byte `offset` places into the serial input, without taking it (-1 if
// there are fewer).  For input(), which waits for a whole line.
int serial_rx_peek(size_t offset) {
    serial_ring_t *rx = &port_mem.serial_rx;
    if (offset >= serial_rx_available()) {
        return -1;
    }
    return rx->data[(rx->read_head + offset) % RING_DATA_SIZE];
}

size_t serial_rx_available(void) {
    serial_ring_t *rx = &port_mem.serial_rx;
    if (rx->write_head >= rx->read_head) {
        return rx->write_head - rx->read_head;
    }
    return RING_DATA_SIZE - rx->read_head + rx->write_head;
}
