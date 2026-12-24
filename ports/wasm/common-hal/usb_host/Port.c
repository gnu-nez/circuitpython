// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_host.Port for the simulator, as the RP2's (ports/raspberrypi/common-hal/usb_host/Port.c): D+ and D- adjacent
// pins (else invalid pins), one Port (the same pins return it, others "usb_host in use"), the pins free and claimed.
// The PIO USB host underneath is the simulator's TinyUSB host layer (port/usb_host_sim.c), its devices the parts on
// the host; starting it mounts them, on TinyUSB's root port 1 (the RP2's CIRCUITPY_USB_HOST_INSTANCE).  On a board
// built with PIO_USB_HOST_ISOCHRONOUS (the Fruit Jam), its ring for isochronous IN endpoints, as the RP2's:
// settings.toml's CIRCUITPY_USB_HOST_ISO_BUFFER_SIZE (rounded up to a power of two, 2048 to 65536 bytes, kept for
// good), or the one a stream claims (usb_host_audio).
#include "py/runtime.h"
#include "shared-bindings/usb_host/Port.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "supervisor/port_heap.h"
#include "supervisor/shared/settings.h"

void wasm_usb_host_start(uint8_t rhport);

#if CIRCUITPY_USB_HOST_ISO_RECORDS && PIO_USB_HOST_ISOCHRONOUS
bool wasm_usb_host_set_iso_ring(uint8_t *buffer, uint32_t size);    // port/usb_host_sim.c

static uint8_t *_iso_settings_buffer = NULL;
static uint32_t _iso_settings_size = 0;
static uint8_t *_iso_claimed_buffer = NULL;

static uint32_t _iso_ring_size(size_t size) {
    uint32_t rounded = 2048;
    while (rounded < size && rounded < 65536) {
        rounded <<= 1;
    }
    return rounded;
}
#endif

static usb_host_port_obj_t usb_host_instance;

usb_host_port_obj_t *common_hal_usb_host_port_construct(const mcu_pin_obj_t *dp, const mcu_pin_obj_t *dm) {
    if ((dp->number + 1 != dm->number)
        && (dp->number - 1 != dm->number)) {
        raise_ValueError_invalid_pins();
    }
    usb_host_port_obj_t *self = &usb_host_instance;
    // Return the singleton if given the same pins.
    if (self->dp != NULL) {
        if (self->dp != dp || self->dm != dm) {
            mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("%q in use"), MP_QSTR_usb_host);
        }
        return self;
    }
    assert_pin_free(dp);
    assert_pin_free(dm);
    claim_pin_for(dp, self);
    claim_pin_for(dm, self);
    self->base.type = &usb_host_port_type;
    self->dp = dp;
    self->dm = dm;
    #if CIRCUITPY_USB_HOST_ISO_RECORDS && PIO_USB_HOST_ISOCHRONOUS
    mp_int_t iso_size = 0;
    if (settings_get_int("CIRCUITPY_USB_HOST_ISO_BUFFER_SIZE", &iso_size) == SETTINGS_OK && iso_size > 0) {
        uint32_t rounded = _iso_ring_size(iso_size);
        uint8_t *iso_buf = port_malloc(rounded, true);
        if (iso_buf != NULL) {
            wasm_usb_host_set_iso_ring(iso_buf, rounded);
            _iso_settings_buffer = iso_buf;
            _iso_settings_size = rounded;
        } else {
            mp_raise_RuntimeError_varg(MP_ERROR_TEXT("Failed to allocate %q buffer"), MP_QSTR_USB_HOST_ISO_BUFFER);
        }
    }
    #endif
    wasm_usb_host_start(1);
    return self;
}

#if CIRCUITPY_USB_HOST_ISO_RECORDS
bool common_hal_usb_host_port_claim_iso_buffer(size_t size) {
    #if PIO_USB_HOST_ISOCHRONOUS
    // A ring left claimed because it was still streaming may be free by now.
    common_hal_usb_host_port_release_iso_buffer();
    if (_iso_claimed_buffer != NULL) {
        return false;
    }
    uint32_t rounded = _iso_ring_size(size);
    uint8_t *buffer = port_malloc(rounded, true);
    if (buffer == NULL) {
        m_malloc_fail(rounded);
    }
    if (!wasm_usb_host_set_iso_ring(buffer, rounded)) {
        port_free(buffer);
        return false;
    }
    _iso_claimed_buffer = buffer;
    return true;
    #else
    (void)size;
    return false;
    #endif
}

void common_hal_usb_host_port_release_iso_buffer(void) {
    #if PIO_USB_HOST_ISOCHRONOUS
    if (_iso_claimed_buffer == NULL) {
        return;
    }
    // While an endpoint still streams into it, it stays claimed, and the next claim tries again.
    if (wasm_usb_host_set_iso_ring(_iso_settings_buffer, _iso_settings_size)) {
        port_free(_iso_claimed_buffer);
        _iso_claimed_buffer = NULL;
    }
    #endif
}
#endif
