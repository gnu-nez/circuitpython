// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// TinyUSB's configuration for the simulator's USB host (port/usb_host_sim.c): host only, no OS, no controller of
// TinyUSB's own (the simulator implements the host functions CircuitPython's usb.core calls; TinyUSB's headers give
// their types and signatures).
#pragma once
#define CFG_TUSB_MCU OPT_MCU_NONE
#define CFG_TUSB_OS OPT_OS_NONE
// The device side only for usb_audio (port/usb_audio_sim.c implements the TinyUSB audio functions it calls; TinyUSB's
// device stack itself isn't compiled), with CircuitPython's own audio settings (supervisor/shared/usb/tusb_config.h).
#if CIRCUITPY_USB_AUDIO || CIRCUITPY_USB_VIDEO || CIRCUITPY_USB_HID || CIRCUITPY_USB_MIDI || CIRCUITPY_USB_CDC
#define CFG_TUD_ENABLED 1
#define CFG_TUD_ENDPOINT0_SIZE 64
#endif
// usb_hid, as CircuitPython's supervisor/shared/usb/tusb_config.h has it.
#if CIRCUITPY_USB_HID
#define CFG_TUD_HID CIRCUITPY_USB_HID
#endif
#if CIRCUITPY_USB_MIDI
#define CFG_TUD_MIDI CIRCUITPY_USB_MIDI
#endif
#if CIRCUITPY_USB_CDC
#define CFG_TUD_CDC 2                       // (supervisor/supervisor.mk: the console and data)
#endif
// (usb_video's settings come on the command line, as supervisor/supervisor.mk gives them: CFG_TUD_VIDEO and its streaming.)
#if CIRCUITPY_USB_AUDIO
#define CFG_TUD_AUDIO 1
#include "shared-module/usb_audio/usb_audio_descriptors.h"
#define CFG_TUD_AUDIO_CTRL_BUF_SZ                   64
#define CFG_TUD_AUDIO_ENABLE_EP_IN                  1
#define CFG_TUD_AUDIO_FUNC_1_EP_IN_SZ_MAX           TUD_AUDIO_EP_SIZE(TUD_OPT_HIGH_SPEED, USB_AUDIO_MAX_SAMPLE_RATE, USB_AUDIO_N_BYTES_PER_SAMPLE, USB_AUDIO_N_CHANNELS)
#define CFG_TUD_AUDIO_FUNC_1_EP_IN_SW_BUF_SZ        (16 * CFG_TUD_AUDIO_FUNC_1_EP_IN_SZ_MAX)
#define CFG_TUD_AUDIO_ENABLE_EP_OUT                 1
#define CFG_TUD_AUDIO_FUNC_1_EP_OUT_SZ_MAX          TUD_AUDIO_EP_SIZE(TUD_OPT_HIGH_SPEED, USB_AUDIO_MAX_SAMPLE_RATE, USB_AUDIO_N_BYTES_PER_SAMPLE, USB_AUDIO_N_CHANNELS)
#define CFG_TUD_AUDIO_FUNC_1_EP_OUT_SW_BUF_SZ       (16 * CFG_TUD_AUDIO_FUNC_1_EP_OUT_SZ_MAX)
#endif
#if !(CIRCUITPY_USB_AUDIO || CIRCUITPY_USB_VIDEO || CIRCUITPY_USB_HID || CIRCUITPY_USB_MIDI || CIRCUITPY_USB_CDC)
#define CFG_TUD_ENABLED 0
#endif
#define CFG_TUH_ENABLED 1
#define CFG_TUH_DEVICE_MAX 4
#define CFG_TUH_HUB 0
#define CFG_TUH_ENUMERATION_BUFSIZE 256
#define CFG_TUH_API_EDPT_XFER 1
#define BOARD_TUH_RHPORT 0
#define CFG_TUH_HID 4                    // (the keyboard workflow, supervisor/shared/usb/host_keyboard.c, over TinyUSB's HID host API)
#define CFG_TUH_HID_EPIN_BUFSIZE 64
#define CFG_TUH_HID_EPOUT_BUFSIZE 64
