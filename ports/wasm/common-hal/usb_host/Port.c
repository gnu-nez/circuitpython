// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_host.Port for the simulator, as the RP2's (ports/raspberrypi/common-hal/usb_host/Port.c): D+ and D- adjacent
// pins (else invalid pins), one Port (the same pins return it, others "usb_host in use"), the pins free and claimed.
// The PIO USB host underneath is the simulator's TinyUSB host layer (port/usb_host_sim.c), its devices the parts on
// the host; starting it mounts them.
#include "py/runtime.h"
#include "shared-bindings/usb_host/Port.h"
#include "shared-bindings/microcontroller/Pin.h"

void wasm_usb_host_start(void);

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
    wasm_usb_host_start();
    return self;
}
