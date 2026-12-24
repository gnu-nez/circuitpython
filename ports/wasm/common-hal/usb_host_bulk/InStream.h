// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "py/obj.h"

// The ring the host fills (Pico-PIO-USB's pio_usb_bulk_ring_t, the fields the RP2's InStream uses).
typedef struct {
    uint8_t *buffer;
    uint32_t capacity;              // a power of two, 4096..65536
    uint32_t write_pos;             // free-running
    uint32_t read_pos;              // free-running
    bool active;                    // the host polls the endpoint into it
    uint32_t overrun_packets;       // packets dropped because the ring was full
    uint64_t last_frame;            // the last frame polled (supervisor ms)
} wasm_bulk_ring_t;

typedef struct {
    mp_obj_base_t base;
    mp_obj_t device;                 // keeps the usb.core.Device alive; NULL once deinited
    wasm_bulk_ring_t *ring;          // port heap; NULL once freed
    uint8_t *storage;
    uint8_t *leftover;               // VM heap: bytes unread when the host ended the stream
    uint32_t leftover_len;
    uint32_t leftover_pos;
    uint32_t lost_packets;           // latched when the ring is freed
    uint8_t device_address;          // copies, so deinit never touches `device`
    uint8_t endpoint;
} usb_host_bulk_instream_obj_t;
