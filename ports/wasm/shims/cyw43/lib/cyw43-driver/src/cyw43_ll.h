// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's stand-in for the CYW43 driver's cyw43_ll.h, for CircuitPython's own cyw43 binding
// (ports/raspberrypi/bindings/cyw43): only the power-save modes it uses, with the driver's values
// (ports/raspberrypi/lib/cyw43-driver/src/cyw43_ll.h), so its PM_* constants are a real board's.
#pragma once
#include <stdbool.h>
#include <stdint.h>
#define CYW43_NO_POWERSAVE_MODE           (0)
#define CYW43_PM1_POWERSAVE_MODE          (1)
#define CYW43_PM2_POWERSAVE_MODE          (2)
