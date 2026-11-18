// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "common-hal/microcontroller/Pin.h"

// spitarget.SPITarget for the simulator: the board as an SPI target, a controller part's transfers clocked into the
// packet it loads by the host (js/bus.mjs: spiTargetTransfer).
typedef struct {
    mp_obj_base_t base;
    const mcu_pin_obj_t *sck, *mosi, *miso, *ss;
    uint32_t host_id;           // (0: deinitialised)
    bool running;               // a packet loaded, not yet closed
} spitarget_spi_target_obj_t;
