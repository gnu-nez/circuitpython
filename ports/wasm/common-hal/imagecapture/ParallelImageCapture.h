// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// imagecapture.ParallelImageCapture for the simulator, as the RP2's (ports/raspberrypi/common-hal/imagecapture): a
// camera's parallel output clocked into a buffer; the camera is a part on those pins (js/devices/ov5640.mjs).
#pragma once
#include "common-hal/microcontroller/Pin.h"
// (The binding's header names the type by this struct's tag.)
struct imagecapture_parallelimagecapture_obj {
    mp_obj_base_t base;
    uint8_t data0, data_count;
    const mcu_pin_obj_t *clock, *vsync, *href;
    bool deinited;
};
