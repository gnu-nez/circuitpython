// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The board's USB device side that its USB device classes share (usb_audio: port/usb_audio_sim.c; usb_video next): what
// the supervisor's USB code does for them on a board, and the host's enumeration.  tud_connected(): the host has
// enumerated the board, once boot.py is done, over USB power only (on battery there is no host); the interface-string
// table (supervisor/shared/usb/usb_desc.c's usb_add_interface_string); usb_background_schedule.  The configuration, as
// usb_desc.c builds it: one descriptor_counts across the classes, from interface 0, endpoint 1 (0 is control), one IN and
// one OUT endpoint in use; strings from 1 (the manufacturer, the product, then the classes); the classes in its order
// (CDC, MSC, HID, MIDI, vendor, video, audio: here those the simulator compiles).  Each class finds its interfaces in the
// configuration as a host does, by the descriptors.
#include <string.h>
#include "py/mpconfig.h"
#if WASM_USB_DEVICE
#include "tusb.h"
#include "supervisor/usb.h"
#if CIRCUITPY_USB_AUDIO
#include "shared-module/usb_audio/__init__.h"
#endif
#if CIRCUITPY_USB_VIDEO
#include "shared-module/usb_video/__init__.h"
#endif
#if CIRCUITPY_USB_HID
#include "shared-module/usb_hid/__init__.h"
#endif
#if CIRCUITPY_USB_MIDI
#include "shared-module/usb_midi/__init__.h"
#endif
#if CIRCUITPY_USB_CDC
#include "shared-module/usb_cdc/__init__.h"
#endif
#include "port/usb_device_sim.h"

// Over USB power or on battery: the alarm module's setting (common-hal/alarm); a board without alarm has no battery mode
// in the simulator, so it's always over USB.
#if CIRCUITPY_ALARM
bool wasm_alarm_usb_power(void);
#else
static bool wasm_alarm_usb_power(void) {
    return true;
}
#endif

static bool enumerated = false;
static bool task_wanted = false;

bool tud_connected(void) {
    return enumerated;
}

void tud_task_ext(uint32_t timeout_ms, bool in_isr) {
    (void)timeout_ms;
    (void)in_isr;
}

void usb_background_schedule(void) {
    task_wanted = true;
}

bool wasm_usb_device_take_task(void) {
    bool t = task_wanted;
    task_wanted = false;
    return t;
}

bool wasm_usb_device_enumerated(void) {
    return enumerated;
}

// The supervisor's string table: the interfaces' names, at the indices the descriptor builders give them.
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

static bool any_class_enabled(void) {
    bool any = false;
    #if CIRCUITPY_USB_CDC
    any = any || usb_cdc_console_enabled() || usb_cdc_data_enabled();
    #endif
    #if CIRCUITPY_USB_HID
    any = any || usb_hid_enabled();
    #endif
    #if CIRCUITPY_USB_MIDI
    any = any || usb_midi_enabled();
    #endif
    #if CIRCUITPY_USB_VIDEO
    any = any || usb_video_enabled();
    #endif
    #if CIRCUITPY_USB_AUDIO
    any = any || usb_audio_enabled();
    #endif
    return any;
}

// The host enumerates: the configuration as usb_desc.c builds it, each class finding its interfaces in it.
static void enumerate(void) {
    static uint8_t desc[1024];
    descriptor_counts_t counts = { .current_interface = 0, .current_endpoint = 1, .num_in_endpoints = 1, .num_out_endpoints = 1 };
    uint8_t string_index = 3;                       // (1 the manufacturer, 2 the product)
    size_t len = 0;
    #if CIRCUITPY_USB_CDC
    if (usb_cdc_console_enabled()) {             // (usb_desc.c: CDC first, the console then data)
        len += usb_cdc_add_descriptor(desc + len, &counts, &string_index, true);
    }
    if (usb_cdc_data_enabled()) {
        len += usb_cdc_add_descriptor(desc + len, &counts, &string_index, false);
    }
    #endif
    #if CIRCUITPY_USB_HID
    if (usb_hid_enabled()) {                    // (usb_desc.c: the report descriptor's length, then after the
        len += usb_hid_add_descriptor(desc + len, &counts, &string_index,     // descriptors usb.c builds it)
            usb_hid_report_descriptor_length(), usb_hid_boot_device());
    }
    #endif
    #if CIRCUITPY_USB_MIDI
    if (usb_midi_enabled()) {
        len += usb_midi_add_descriptor(desc + len, &counts, &string_index);
    }
    #endif
    #if CIRCUITPY_USB_VIDEO
    if (usb_video_enabled()) {
        len += usb_video_add_descriptor(desc + len, &counts, &string_index);
    }
    #endif
    #if CIRCUITPY_USB_AUDIO
    if (usb_audio_enabled()) {
        len += usb_audio_add_descriptor(desc + len, &counts, &string_index);
    }
    #endif
    #if CIRCUITPY_USB_HID
    usb_hid_build_report_descriptor();
    wasm_usb_hid_found(desc, len);
    #endif
    #if CIRCUITPY_USB_MIDI
    wasm_usb_midi_found(desc, len);
    #endif
    #if CIRCUITPY_USB_VIDEO
    wasm_usb_video_found(desc, len);
    #endif
    #if CIRCUITPY_USB_AUDIO
    wasm_usb_audio_found(desc, len);
    #endif
    enumerated = true;
}

// At each VM's start (supervisor/shared/usb.c's usb_setup_with_vm); the host enumerates the board on the first program
// after boot.py, over USB.
void wasm_usb_device_vm_start(bool after_boot) {
    #if CIRCUITPY_USB_HID
    if (!after_boot && !enumerated) {
        usb_hid_set_defaults();                 // (supervisor/shared/usb.c's usb_set_defaults, before boot.py)
    }
    #endif
    #if CIRCUITPY_USB_MIDI
    if (!after_boot && !enumerated) {
        usb_midi_set_defaults();
    }
    #endif
    #if CIRCUITPY_USB_CDC
    if (!after_boot && !enumerated) {
        usb_cdc_set_defaults();
    }
    #endif
    if (after_boot && !enumerated && any_class_enabled() && wasm_alarm_usb_power()) {
        enumerate();
    }
    #if CIRCUITPY_USB_HID
    usb_hid_setup_devices();                    // (usb_setup_with_vm)
    #endif
    #if CIRCUITPY_USB_MIDI
    usb_midi_setup_ports();                     // (usb_setup_with_vm)
    #endif
    #if CIRCUITPY_USB_AUDIO
    wasm_usb_audio_vm_start();
    #endif
}

// The boot step done, the program about to start: the host enumerates the board if it hasn't (with no boot.py the
// program runs in the VM that started before it, which didn't).
void wasm_usb_device_boot_done(void) {
    if (!enumerated && any_class_enabled() && wasm_alarm_usb_power()) {
        enumerate();
    }
}

// A chip reset: the host sees the board go and come back.
void wasm_usb_device_reset(void) {
    enumerated = false;
    #if CIRCUITPY_USB_HID
    wasm_usb_hid_reset();
    #endif
    #if CIRCUITPY_USB_MIDI
    wasm_usb_midi_reset();
    #endif
    #if CIRCUITPY_USB_CDC
    wasm_usb_cdc_reset();
    #endif
    #if CIRCUITPY_USB_VIDEO
    wasm_usb_video_reset();
    #endif
    #if CIRCUITPY_USB_AUDIO
    wasm_usb_audio_reset();
    #endif
}

// Each millisecond of the host's, from the outermost background run (port/vm_abort.c): the classes' host steps, in the
// supervisor's order (usb.c: usb_video_task, then usb_audio_task).
void wasm_usb_device_host_step(void) {
    if (enumerated) {
        #if CIRCUITPY_USB_CDC
        wasm_usb_cdc_host_step();
        #endif
        #if CIRCUITPY_USB_HID
        wasm_usb_hid_host_step();
        #endif
        #if CIRCUITPY_USB_MIDI
        wasm_usb_midi_host_step();
        #endif
        #if CIRCUITPY_USB_VIDEO
        wasm_usb_video_host_step();
        #endif
        #if CIRCUITPY_USB_AUDIO
        wasm_usb_audio_host_step();
        #endif
    }
}
#endif
