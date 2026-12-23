// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for the CYW43 driver's cyw43.h: the chip's state and its power management, which
// port/cyw43.c records (there's no radio to set).
#pragma once
#include "lib/cyw43-driver/src/cyw43_ll.h"
typedef struct { uint32_t pm; } cyw43_t;
extern cyw43_t cyw43_state;
int cyw43_wifi_pm(cyw43_t *self, uint32_t pm);
