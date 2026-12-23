// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// max3421e's per-port functions for the simulator (each port wires the chip's interrupt line to its own interrupt
// controller: ports/espressif/common-hal/max3421e).  The simulator models no MAX3421E registers: CircuitPython's
// shared module's TinyUSB calls go to the simulator's USB host layer (port/usb_host_sim.c), whose background task
// does the work the interrupt would set going; so there's no interrupt line to wire.
#include "shared-module/max3421e/Max3421E.h"

void common_hal_max3421e_max3421e_init_irq(max3421e_max3421e_obj_t *self) {
    (void)self;
}

void common_hal_max3421e_max3421e_deinit_irq(max3421e_max3421e_obj_t *self) {
    (void)self;
}

void common_hal_max3421e_max3421e_irq_enabled(max3421e_max3421e_obj_t *self, bool enabled) {
    (void)self;
    (void)enabled;
}
