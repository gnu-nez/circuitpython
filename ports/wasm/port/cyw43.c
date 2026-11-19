// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The CYW43439 Wi-Fi chip's state for CircuitPython's own cyw43 binding (ports/raspberrypi/bindings/cyw43): its power
// management is recorded, as the driver would hand it to the chip (cyw43.get_power_management() reads the binding's).
#include "lib/cyw43-driver/src/cyw43.h"
cyw43_t cyw43_state;
int cyw43_wifi_pm(cyw43_t *self, uint32_t pm) {
    self->pm = pm;
    return 0;
}
