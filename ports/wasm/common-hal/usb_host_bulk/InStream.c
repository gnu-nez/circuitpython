// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_host_bulk.InStream for the simulator, as the RP2's (ports/raspberrypi/common-hal/usb_host_bulk/InStream.c) over
// Pico-PIO-USB's bulk stream (pio_usb_bulk_stream.h): the host polls the endpoint every 1 ms frame, one transaction
// and then up to 15 more while the device answers with data, into a ring the stream owns (in internal RAM); a packet
// that doesn't fit is dropped and counted (lost_packets); a NAK ends the frame's transactions; a STALL, or the device
// going, ends the stream.  The simulated host does the polling from its background task (port/usb_host_sim.c:
// wasm_usb_host_bulk_poll), for the frames gone by since it last did.

#include <string.h>

#include "shared-bindings/usb_host_bulk/InStream.h"

#include "py/runtime.h"
#include "shared-bindings/usb/core/__init__.h"
#include "shared-bindings/usb/core/Device.h"
#include "supervisor/port_heap.h"
#include "supervisor/shared/tick.h"
#include "tusb.h"
#include "port/hw_imports.h"

#define BULK_STREAM_SLOTS (32)                  // (PIO_USB_EP_POOL_CNT)
#define BULK_STREAM_PACKET (64)                 // a full-speed bulk endpoint's largest packet
#define BULK_STREAM_FRAME_PACKETS (16)          // the frame's transaction and BULK_STREAM_BURST_MAX_PACKETS more

static usb_host_bulk_instream_obj_t *_active[BULK_STREAM_SLOTS];

static void _forget(usb_host_bulk_instream_obj_t *self) {
    for (size_t i = 0; i < MP_ARRAY_SIZE(_active); i++) {
        if (_active[i] == self) {
            _active[i] = NULL;
        }
    }
}

// The host no longer polls into the ring (its stop() returning, at once here); the ring is kept, so that the bytes
// captured before the stop can still be read.
static void _stop(usb_host_bulk_instream_obj_t *self) {
    self->ring->active = false;
    _forget(self);
}

static uint32_t _ring_in_waiting(wasm_bulk_ring_t *ring) {
    uint32_t available = ring->write_pos - ring->read_pos;
    return available > ring->capacity ? 0 : available;
}

static uint32_t _ring_read(wasm_bulk_ring_t *ring, uint8_t *dest, uint32_t len) {
    uint32_t n = MIN(len, _ring_in_waiting(ring));
    for (uint32_t i = 0; i < n; i++) {
        dest[i] = ring->buffer[(ring->read_pos + i) & (ring->capacity - 1)];
    }
    ring->read_pos += n;
    return n;
}

static void _ring_write(wasm_bulk_ring_t *ring, const uint8_t *data, uint32_t len) {
    uint32_t used = ring->write_pos - ring->read_pos;
    if (used > ring->capacity || len > ring->capacity - used) {
        ring->overrun_packets++;
        return;
    }
    for (uint32_t i = 0; i < len; i++) {
        ring->buffer[(ring->write_pos + i) & (ring->capacity - 1)] = data[i];
    }
    ring->write_pos += len;
}

static void _free_ring(usb_host_bulk_instream_obj_t *self) {
    self->lost_packets = self->ring->overrun_packets;
    port_free(self->storage);
    port_free(self->ring);
    self->ring = NULL;
    self->storage = NULL;
    self->device = MP_OBJ_NULL;
}

// A stream the host ended (the endpoint stalled, the device went or was reconfigured): its unread bytes moved to the
// VM heap, its ring freed; false, leaving it as it was, with no room for them.
static bool _retire(usb_host_bulk_instream_obj_t *self) {
    uint32_t remaining = _ring_in_waiting(self->ring);
    if (remaining > 0) {
        uint8_t *leftover = m_malloc_maybe_without_collect(remaining);
        if (leftover == NULL) {
            return false;
        }
        _ring_read(self->ring, leftover, remaining);
        self->leftover = leftover;
        self->leftover_len = remaining;
        self->leftover_pos = 0;
    }
    _free_ring(self);
    return true;
}

void common_hal_usb_host_bulk_instream_construct(usb_host_bulk_instream_obj_t *self,
    usb_core_device_obj_t *device, uint8_t endpoint, uint32_t buffer_size) {
    size_t slot = MP_ARRAY_SIZE(_active);
    for (size_t i = 0; i < MP_ARRAY_SIZE(_active); i++) {
        usb_host_bulk_instream_obj_t *other = _active[i];
        if (other != NULL && !other->ring->active) {
            _active[i] = other = NULL;
        }
        if (other == NULL) {
            slot = i;
        } else if (other->device_address == device->device_address && other->endpoint == endpoint) {
            mp_raise_RuntimeError(MP_ERROR_TEXT("Already running"));
        }
    }
    if (slot == MP_ARRAY_SIZE(_active)) {
        mp_raise_RuntimeError_varg(MP_ERROR_TEXT("Too many %q"), MP_QSTR_InStream);
    }
    tuh_bus_info_t bus_info;
    if (!tuh_bus_info_get(device->device_address, &bus_info) || bus_info.rhport < 1 ||
        bus_info.speed != TUSB_SPEED_FULL) {
        mp_raise_usb_core_USBError(MP_ERROR_TEXT("Operation or feature not supported"));
    }
    if (!common_hal_usb_core_device_open_endpoint(device, endpoint)) {
        mp_raise_usb_core_USBError(MP_ERROR_TEXT("Invalid %q"), MP_QSTR_endpoint);
    }
    // Pico-PIO-USB's start: refused for an endpoint that isn't a bulk IN one of at most 64 bytes.
    const uint8_t *desc = device->configuration_descriptor;
    bool bulk = false;
    if (desc != NULL) {
        const uint8_t *end = desc + tu_le16toh(((const tusb_desc_configuration_t *)desc)->wTotalLength);
        for (const uint8_t *p = tu_desc_next(desc); p < end; p = tu_desc_next(p)) {
            const tusb_desc_endpoint_t *ep = (const tusb_desc_endpoint_t *)p;
            if (tu_desc_type(p) == TUSB_DESC_ENDPOINT && ep->bEndpointAddress == endpoint) {
                bulk = ep->bmAttributes.xfer == TUSB_XFER_BULK && tu_edpt_packet_size(ep) <= BULK_STREAM_PACKET;
                break;
            }
        }
    }
    wasm_bulk_ring_t *ring = port_malloc(sizeof(*ring), true);
    if (ring == NULL) {
        mp_raise_msg(&mp_type_MemoryError, MP_ERROR_TEXT("Could not allocate DMA capable buffer"));
    }
    memset(ring, 0, sizeof(*ring));
    uint8_t *storage = port_malloc(buffer_size, true);
    if (storage == NULL) {
        port_free(ring);
        mp_raise_msg(&mp_type_MemoryError, MP_ERROR_TEXT("Could not allocate DMA capable buffer"));
    }
    if (!bulk) {
        port_free(storage);
        port_free(ring);
        mp_raise_usb_core_USBError(MP_ERROR_TEXT("Invalid %q"), MP_QSTR_endpoint);
    }
    ring->buffer = storage;
    ring->capacity = buffer_size;
    ring->active = true;
    ring->last_frame = supervisor_ticks_ms64();
    self->device = MP_OBJ_FROM_PTR(device);
    self->ring = ring;
    self->storage = storage;
    self->leftover = NULL;
    self->leftover_len = 0;
    self->leftover_pos = 0;
    self->lost_packets = 0;
    self->device_address = device->device_address;
    self->endpoint = endpoint;
    _active[slot] = self;
}

bool common_hal_usb_host_bulk_instream_deinited(usb_host_bulk_instream_obj_t *self) {
    if (self->device != MP_OBJ_NULL && !self->ring->active) {
        _retire(self);
    }
    return self->device == MP_OBJ_NULL;
}

// Also the finaliser
void common_hal_usb_host_bulk_instream_deinit(usb_host_bulk_instream_obj_t *self) {
    if (self->device != MP_OBJ_NULL) {
        _stop(self);
        _free_ring(self);
    }
    self->leftover = NULL;
    self->leftover_len = 0;
    self->leftover_pos = 0;
}

uint32_t common_hal_usb_host_bulk_instream_read(usb_host_bulk_instream_obj_t *self, uint8_t *data, uint32_t len) {
    if (self->ring != NULL) {
        return _ring_read(self->ring, data, len);
    }
    uint32_t count = MIN(len, self->leftover_len - self->leftover_pos);
    if (count > 0) {
        memcpy(data, self->leftover + self->leftover_pos, count);
        self->leftover_pos += count;
    }
    if (self->leftover != NULL && self->leftover_pos == self->leftover_len) {
        m_del(uint8_t, self->leftover, self->leftover_len);
        self->leftover = NULL;
        self->leftover_len = 0;
        self->leftover_pos = 0;
    }
    return count;
}

uint32_t common_hal_usb_host_bulk_instream_get_in_waiting(usb_host_bulk_instream_obj_t *self) {
    if (self->ring != NULL) {
        return _ring_in_waiting(self->ring);
    }
    return self->leftover_len - self->leftover_pos;
}

uint32_t common_hal_usb_host_bulk_instream_get_lost_packets(usb_host_bulk_instream_obj_t *self) {
    if (self->ring != NULL) {
        return self->ring->overrun_packets;
    }
    return self->lost_packets;
}

void common_hal_usb_host_bulk_instream_reset_input_buffer(usb_host_bulk_instream_obj_t *self) {
    self->ring->read_pos = self->ring->write_pos;
}

static void _stop_matching(uint8_t device_address, usb_core_device_obj_t *device) {
    for (size_t i = 0; i < MP_ARRAY_SIZE(_active); i++) {
        usb_host_bulk_instream_obj_t *stream = _active[i];
        if (stream == NULL) {
            continue;
        }
        if (device != NULL ? stream->device == MP_OBJ_FROM_PTR(device) :
            stream->device_address == device_address) {
            _stop(stream);
        }
    }
}

void usb_host_bulk_stop_device(uint8_t device_address) {
    _stop_matching(device_address, NULL);
}

bool usb_host_bulk_endpoint_busy(uint8_t device_address, uint8_t endpoint) {
    for (size_t i = 0; i < MP_ARRAY_SIZE(_active); i++) {
        usb_host_bulk_instream_obj_t *stream = _active[i];
        if (stream != NULL && stream->device_address == device_address &&
            stream->endpoint == endpoint && stream->ring->active) {
            return true;
        }
    }
    return false;
}

void usb_host_bulk_device_deinit(usb_core_device_obj_t *device) {
    _stop_matching(0, device);
}

// The host's polls of each stream for the frames gone by (at most a second's: a background task that ran no sooner
// lost the rest, as a ring that filled would have): a frame's transactions end at a NAK (hw_usbh_in's -1); a STALL or
// a device gone (below -1) ends the stream.
void wasm_usb_host_bulk_poll(void) {
    uint64_t now = supervisor_ticks_ms64();
    uint8_t packet[BULK_STREAM_PACKET];
    for (size_t i = 0; i < MP_ARRAY_SIZE(_active); i++) {
        usb_host_bulk_instream_obj_t *s = _active[i];
        if (s == NULL || !s->ring->active) {
            continue;
        }
        uint64_t frames = now - s->ring->last_frame;
        s->ring->last_frame = now;
        if (frames > 1000) {
            frames = 1000;
        }
        for (uint64_t f = 0; f < frames && s->ring->active; f++) {
            for (int t = 0; t < BULK_STREAM_FRAME_PACKETS; t++) {
                int32_t n = hw_usbh_in(s->device_address, s->endpoint, packet, sizeof(packet));
                if (n == -1) {
                    break;
                }
                if (n < -1) {
                    s->ring->active = false;    // (its slot is let go when another stream starts, as the RP2's)
                    break;
                }
                _ring_write(s->ring, packet, (uint32_t)n);
            }
        }
    }
}
