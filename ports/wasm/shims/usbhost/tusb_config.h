// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// TinyUSB's configuration for the simulator's USB host (port/usb_host_sim.c): host only, no OS, no controller of
// TinyUSB's own (the simulator implements the host functions CircuitPython's usb.core calls; TinyUSB's headers give
// their types and signatures).
#pragma once
#define CFG_TUSB_MCU OPT_MCU_NONE
#define CFG_TUSB_OS OPT_OS_NONE
#define CFG_TUD_ENABLED 0
#define CFG_TUH_ENABLED 1
#define CFG_TUH_DEVICE_MAX 4
#define CFG_TUH_HUB 0
#define CFG_TUH_ENUMERATION_BUFSIZE 256
#define CFG_TUH_API_EDPT_XFER 1
#define BOARD_TUH_RHPORT 0
#define CFG_TUH_HID 4                    // (the keyboard workflow, supervisor/shared/usb/host_keyboard.c, over TinyUSB's HID host API)
#define CFG_TUH_HID_EPIN_BUFSIZE 64
#define CFG_TUH_HID_EPOUT_BUFSIZE 64
