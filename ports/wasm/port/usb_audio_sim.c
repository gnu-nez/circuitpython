// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_audio's USB side: the TinyUSB device audio functions CircuitPython's shared module calls (shared-module/usb_audio),
// over TinyUSB's own FIFOs, and the host computer, played by the simulator through the callbacks the module implements,
// as TinyUSB's device stack would call them.  The host enumerates by the descriptors CircuitPython builds
// (usb_audio_add_descriptor, as the supervisor's usb_desc.c calls it): an audio-streaming interface whose alternate
// setting has an IN endpoint is the microphone, OUT the speaker.  It opens the microphone's when the page or a test
// listens (js: bus.usbAudio), takes one 1 ms frame of it each millisecond, calling tud_audio_tx_done_isr after each as
// the device stack does, and gives what it took to js; it plays js's PCM into the speaker's.  tud_connected(): the host
// has enumerated the board: once boot.py is done, over USB power only (enable()'s "Cannot change USB devices now").
#include <string.h>
#include "py/mpconfig.h"
#if CIRCUITPY_USB_AUDIO
#include "tusb.h"
#include "common/tusb_fifo.h"
#include "supervisor/usb.h"
#include "supervisor/shared/tick.h"
#include "shared-module/usb_audio/__init__.h"
#include "port/hw_imports.h"

// Over USB power or on battery: the alarm module's setting (common-hal/alarm); a board without alarm has no battery mode
// in the simulator, so it's always over USB.
#if CIRCUITPY_ALARM
bool wasm_alarm_usb_power(void);
#else
static bool wasm_alarm_usb_power(void) {
    return true;
}
#endif

static tu_fifo_t in_ff, out_ff;
static uint8_t in_buf[CFG_TUD_AUDIO_FUNC_1_EP_IN_SW_BUF_SZ], out_buf[CFG_TUD_AUDIO_FUNC_1_EP_OUT_SW_BUF_SZ];
static bool fifos_ready = false;
static bool enumerated = false;             // the host has the board's descriptors (after boot.py, over USB)
static int mic_itf = -1, spk_itf = -1;      // from the descriptors
static int mic_channels = 0, spk_channels = 0, mic_subslot = 0, spk_subslot = 0;   // (UAC2 AS_GENERAL's bNrChannels, FORMAT_TYPE I's bSubslotSize)
static bool mic_open = false, spk_open = false;
static uint64_t last_ms = 0;
static uint8_t ctrl_resp[CFG_TUD_AUDIO_CTRL_BUF_SZ];
static int ctrl_len = -1;
static bool task_wanted = false;
static uint32_t mic_frames = 0;           // microphone frames the host has taken (usb_audio_host_state)

static void fifos(void) {
    if (!fifos_ready) {
        tu_fifo_config(&in_ff, in_buf, sizeof(in_buf), false);
        tu_fifo_config(&out_ff, out_buf, sizeof(out_buf), false);
        fifos_ready = true;
    }
}

bool tud_connected(void) {
    return enumerated;
}

void tud_task_ext(uint32_t timeout_ms, bool in_isr) {
    (void)timeout_ms;
    (void)in_isr;
}

uint16_t tud_audio_n_write(uint8_t func_id, const void *data, uint16_t len) {
    (void)func_id;
    fifos();
    return tu_fifo_write_n(&in_ff, data, len);
}

tu_fifo_t *tud_audio_n_get_ep_in_ff(uint8_t func_id) {
    (void)func_id;
    fifos();
    return &in_ff;
}

uint16_t tud_audio_n_available(uint8_t func_id) {
    (void)func_id;
    fifos();
    return tu_fifo_count(&out_ff);
}

uint16_t tud_audio_n_read(uint8_t func_id, void *buffer, uint16_t bufsize) {
    (void)func_id;
    fifos();
    return tu_fifo_read_n(&out_ff, buffer, bufsize);
}

bool tud_audio_n_clear_ep_out_ff(uint8_t func_id) {
    (void)func_id;
    fifos();
    tu_fifo_clear(&out_ff);         // (void in this TinyUSB)
    return true;
}

// The module's answer to a GET request (the data stage the device stack would send).
bool tud_audio_buffer_and_schedule_control_xfer(uint8_t rhport, tusb_control_request_t const *p_request, void *data, uint16_t len) {
    (void)rhport;
    uint16_t n = len < p_request->wLength ? len : p_request->wLength;
    if (n > sizeof(ctrl_resp)) {
        n = sizeof(ctrl_resp);
    }
    memcpy(ctrl_resp, data, n);
    ctrl_len = n;
    return true;
}

void usb_background_schedule(void) {
    task_wanted = true;
}

// The supervisor's string table (supervisor/shared/usb/usb_desc.c's usb_add_interface_string): the interfaces' names,
// at the indices the descriptor builders give them (the host can read them as string descriptors).
#define WASM_USB_MAX_STRINGS 16
static const char *interface_strings[WASM_USB_MAX_STRINGS];

void usb_add_interface_string(uint8_t interface_string_index, const char str[]) {
    if (interface_string_index < WASM_USB_MAX_STRINGS) {
        interface_strings[interface_string_index] = str;
    }
}

const char *wasm_usb_interface_string(uint8_t index) {
    return index < WASM_USB_MAX_STRINGS ? interface_strings[index] : NULL;
}

// The host enumerates: CircuitPython's own descriptors, parsed for the audio-streaming interfaces' endpoints.
static void enumerate(void) {
    static uint8_t desc[512];
    descriptor_counts_t counts = { 0 };
    uint8_t string_index = 4;
    size_t len = usb_audio_add_descriptor(desc, &counts, &string_index);
    int itf = -1, alt = 0, cls = 0, sub = 0, channels = 0, subslot = 0;
    for (size_t i = 0; i + 2 <= len && desc[i] >= 2; i += desc[i]) {
        if (desc[i + 1] == TUSB_DESC_INTERFACE && desc[i] >= 9) {
            itf = desc[i + 2];
            alt = desc[i + 3];
            cls = desc[i + 5];
            sub = desc[i + 6];
            channels = subslot = 0;
        } else if (desc[i + 1] == TUSB_DESC_CS_INTERFACE && cls == TUSB_CLASS_AUDIO && sub == 2 && alt == 1) {
            if (desc[i + 2] == 0x01 && desc[i] >= 11) {         // AS_GENERAL: bNrChannels
                channels = desc[i + 10];
            } else if (desc[i + 2] == 0x02 && desc[i] >= 6) {  // FORMAT_TYPE I: bFormatType at 3, bSubslotSize at 4
                subslot = desc[i + 4];
            }
        } else if (desc[i + 1] == TUSB_DESC_ENDPOINT && cls == TUSB_CLASS_AUDIO && sub == 2 && alt == 1) {
            if (desc[i + 2] & 0x80) {
                mic_itf = itf;
                mic_channels = channels;
                mic_subslot = subslot;
            } else {
                spk_itf = itf;
                spk_channels = channels;
                spk_subslot = subslot;
            }
        }
    }
    enumerated = true;
}

// At each VM's start (supervisor/shared/usb.c's usb_setup_with_vm: usb_audio_setup_singletons); the host enumerates the
// board on the first program after boot.py, over USB.
void wasm_usb_audio_vm_start(bool after_boot) {
    fifos();
    if (after_boot && !enumerated && usb_audio_enabled() && wasm_alarm_usb_power()) {
        enumerate();
    }
    usb_audio_setup_singletons();
}

// A chip reset: the host sees the board go and come back.
void wasm_usb_audio_reset(void) {
    enumerated = false;
    mic_open = spk_open = false;
    mic_itf = spk_itf = -1;
}

static void set_itf(int itf, bool on) {
    tusb_control_request_t req = { .bmRequestType = 0x01, .bRequest = TUSB_REQ_SET_INTERFACE, .wValue = on ? 1 : 0, .wIndex = (uint16_t)itf, .wLength = 0 };
    tud_audio_set_itf_cb(0, &req);
}

// The host asks for the clock's current sample rate (UAC2: GET CUR of the clock source's sampling frequency control):
// what the module answers, or -1.
__attribute__((export_name("usb_audio_host_sample_rate")))
int32_t wasm_usb_audio_host_get_sample_rate(void) {
    if (!enumerated) {
        return -1;
    }
    tusb_control_request_t req = { .bmRequestType = 0xA1, .bRequest = AUDIO20_CS_REQ_CUR, .wValue = (uint16_t)(AUDIO20_CS_CTRL_SAM_FREQ << 8),
                                   .wIndex = (uint16_t)(USB_AUDIO_ENTITY_CLOCK_SOURCE << 8), .wLength = 4 };
    ctrl_len = -1;
    if (!tud_audio_get_req_entity_cb(0, &req) || ctrl_len < 4) {
        return -1;
    }
    return (int32_t)(ctrl_resp[0] | (ctrl_resp[1] << 8) | (ctrl_resp[2] << 16) | ((uint32_t)ctrl_resp[3] << 24));
}

// The host's view, for tools and tests: bit 0 enumerated, 1 the microphone's stream open, 2 the speaker's; bits 8-15 the
// microphone's interface + 1 (0: none found), 16-23 the speaker's; 24-27 the microphone's channels, 28-31 the
// speaker's (from the descriptors); the frames taken, through *frames.
__attribute__((export_name("usb_audio_host_state")))
uint32_t wasm_usb_audio_host_state(uint32_t *frames) {
    if (frames) {
        *frames = mic_frames;
    }
    return (enumerated ? 1u : 0u) | (mic_open ? 2u : 0u) | (spk_open ? 4u : 0u) | ((uint32_t)(mic_itf + 1) << 8) | ((uint32_t)(spk_itf + 1) << 16)
           | ((uint32_t)(mic_channels & 0xf) << 24) | ((uint32_t)(spk_channels & 0xf) << 28);
}

// Each millisecond of the host's: open or close the streams as js wants, take one frame of the microphone's, give js's
// PCM to the speaker's; from the outermost background run (port/vm_abort.c).
void wasm_usb_audio_host_step(void) {
    if (!enumerated) {
        return;
    }
    uint32_t want = hw_usb_audio_host_flags();      // bit 0: listen to the microphone; bit 1: play to the speaker
    bool want_mic = (want & 1) && mic_itf >= 0, want_spk = (want & 2) && spk_itf >= 0;
    if (want_mic != mic_open) {
        mic_open = want_mic;
        set_itf(mic_itf, mic_open);
    }
    if (want_spk != spk_open) {
        spk_open = want_spk;
        set_itf(spk_itf, spk_open);
    }
    uint64_t now = supervisor_ticks_ms64();
    if (last_ms == 0 || now - last_ms > 50) {
        last_ms = now;
    }
    static uint8_t buf[CFG_TUD_AUDIO_FUNC_1_EP_IN_SZ_MAX];
    // A frame as the descriptors say (a host takes the channels and sample size from them, not from the program).
    uint32_t frame = usb_audio_sample_rate / 1000 * (uint32_t)(mic_subslot ? mic_subslot : USB_AUDIO_N_BYTES_PER_SAMPLE)
        * (uint32_t)(mic_channels ? mic_channels : 1);
    uint32_t spk_frame = usb_audio_sample_rate / 1000 * (uint32_t)(spk_subslot ? spk_subslot : USB_AUDIO_N_BYTES_PER_SAMPLE)
        * (uint32_t)(spk_channels ? spk_channels : 1);
    if (spk_frame > sizeof(buf)) {
        spk_frame = sizeof(buf);
    }
    if (frame > sizeof(buf)) {
        frame = sizeof(buf);
    }
    for (; last_ms < now; last_ms++) {
        if (mic_open) {
            usb_audio_task();
            uint16_t n = tu_fifo_read_n(&in_ff, buf, (uint16_t)frame);
            hw_usb_audio_mic(buf, n);
            mic_frames++;
            tud_audio_tx_done_isr(0, n, 0, 0x81, 1);
        }
        if (spk_open) {
            uint32_t n = hw_usb_audio_spk(buf, spk_frame);
            if (n) {
                tu_fifo_write_n(&out_ff, buf, (uint16_t)n);
            }
        }
    }
    if (task_wanted || spk_open) {
        task_wanted = false;
        usb_audio_task();
    }
}
#endif
