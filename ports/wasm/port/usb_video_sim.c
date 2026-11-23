// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_video's USB side: the TinyUSB video functions CircuitPython's shared module calls (shared-module/usb_video), and the
// host computer, played by the simulator through the callbacks the module implements, as TinyUSB's device stack would
// call them.  Bulk streaming, as supervisor/supervisor.mk configures it (CFG_TUD_VIDEO_STREAMING_BULK): no alternate
// setting to switch on, streaming begins when the host commits its probe (tud_video_commit_cb, dwFrameInterval setting
// the module's interval).  The host finds the video-streaming interface and the frame's size in the configuration (UAC's
// VS_FRAME_UNCOMPRESSED: wWidth, wHeight) as a host does; a frame the module sends goes to js (bus.usbVideoHost()), and
// its transfer completes on the host's next millisecond (tud_video_frame_xfer_complete_cb), as a transfer does.
#include <string.h>
#include "py/mpconfig.h"
#if CIRCUITPY_USB_VIDEO
#include "tusb.h"
#include "supervisor/usb.h"                 // (descriptor_counts_t, which usb_video's header uses)
#include "shared-module/usb_video/__init__.h"
#include "port/hw_imports.h"
#include "port/usb_device_sim.h"

static int vs_itf = -1;
static uint16_t frame_width = 0, frame_height = 0;
static bool streaming = false, xfer_pending = false;
static uint32_t frames = 0;

bool tud_video_n_streaming(uint_fast8_t ctl_idx, uint_fast8_t stm_idx) {
    (void)ctl_idx;
    (void)stm_idx;
    return streaming;
}

bool tud_video_n_frame_xfer(uint_fast8_t ctl_idx, uint_fast8_t stm_idx, void *buffer, size_t bufsize) {
    (void)ctl_idx;
    (void)stm_idx;
    if (!streaming || xfer_pending) {
        return false;
    }
    hw_usb_video_frame(buffer, (uint32_t)bufsize);
    xfer_pending = true;
    return true;
}

// usb_video's interface in the configuration: the video-streaming interface (class 0x0E, subclass 2) and its frame's
// size (VS_FRAME_UNCOMPRESSED, subtype 0x05: wWidth at 5, wHeight at 7).
void wasm_usb_video_found(const uint8_t *desc, size_t len) {
    int itf = -1, cls = 0, sub = 0;
    vs_itf = -1;
    for (size_t i = 0; i + 2 <= len && desc[i] >= 2; i += desc[i]) {
        if (desc[i + 1] == TUSB_DESC_INTERFACE && desc[i] >= 9) {
            itf = desc[i + 2];
            cls = desc[i + 5];
            sub = desc[i + 6];
            if (cls == TUSB_CLASS_VIDEO && sub == 2) {
                vs_itf = itf;
            }
        } else if (desc[i + 1] == TUSB_DESC_CS_INTERFACE && cls == TUSB_CLASS_VIDEO && sub == 2 && desc[i + 2] == 0x05 && desc[i] >= 9) {
            frame_width = (uint16_t)(desc[i + 5] | (desc[i + 6] << 8));
            frame_height = (uint16_t)(desc[i + 7] | (desc[i + 8] << 8));
        }
    }
}

void wasm_usb_video_reset(void) {
    streaming = xfer_pending = false;
    vs_itf = -1;
}

// The host's view, for tools and tests: bit 0 streaming, bits 8-15 the interface + 1, 16-31 the frame's width; *height,
// *count the frames taken.
__attribute__((export_name("usb_video_host_state")))
uint32_t wasm_usb_video_host_state(uint32_t *height, uint32_t *count) {
    if (height) {
        *height = frame_height;
    }
    if (count) {
        *count = frames;
    }
    return (streaming ? 1u : 0u) | ((uint32_t)((vs_itf + 1) & 0xff) << 8) | ((uint32_t)frame_width << 16);
}

// Each millisecond of the host's (port/usb_device_sim.c): open or close the stream as js wants (opening commits the
// interval js asks for), complete a transfer, and the supervisor's usb_video_task (supervisor/shared/usb/usb.c).
void wasm_usb_video_host_step(void) {
    uint32_t interval_ms = 0;
    bool want = vs_itf >= 0 && hw_usb_video_host_wants(&interval_ms);
    if (want && !streaming) {
        video_probe_and_commit_control_t params;
        memset(&params, 0, sizeof(params));
        params.dwFrameInterval = (interval_ms ? interval_ms : 100) * 10000;     // (100 ns units)
        params.bFormatIndex = 1;
        params.bFrameIndex = 1;
        tud_video_commit_cb(0, 0, &params);
        streaming = true;
    } else if (!want && streaming) {
        streaming = false;
        xfer_pending = false;
    }
    if (xfer_pending) {
        xfer_pending = false;
        frames++;
        tud_video_frame_xfer_complete_cb(0, 0);
    }
    usb_video_task();
}
#endif
