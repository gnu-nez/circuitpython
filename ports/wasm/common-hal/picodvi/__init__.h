// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2025 Jeff Epler for Adafruit Industries
//
// SPDX-License-Identifier: MIT
//
// The simulator's copy of CircuitPython's ports/raspberrypi/common-hal/picodvi/__init__.h, for its __init__.c, which
// the simulator builds as it is.

#pragma once

#include "shared-module/framebufferio/FramebufferDisplay.h"

// Build the board's DVI display at start-up if a monitor is detected, and
// make it the primary display. Does nothing in safe mode.
extern void picodvi_autoconstruct(void);

// The display picodvi_autoconstruct() builds, exposed as board.DISPLAY.
// When no display was built, it acts like a released display.
extern framebufferio_framebufferdisplay_obj_t picodvi_board_display;
