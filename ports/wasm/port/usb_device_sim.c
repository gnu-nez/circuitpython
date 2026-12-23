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
#include "supervisor/shared/safe_mode.h"
#include "port/constants.h"            // (the chip's USB endpoints: chips/<chip>/chip.h)
#include <stdio.h>
#include <string.h>
#include "py/mpconfig.h"
#if WASM_USB_DEVICE
#include "tusb.h"
#include "extmod/vfs_fat.h"               // (fs_user_mount_t, for usb_msc_remount)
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

// What CircuitPython's storage module calls, built with USB (Makefile's STORAGE_USB_CFLAGS): usb_msc_remount after
// storage.remount() tells a board's USB host the drive changed; the simulator shares its drive with its host by its own
// path (the drive's owner, port/fat_seed.c), so there is nothing to tell.  usb_disconnect, before
// storage.erase_filesystem() resets the board: the host loses the board, as a chip reset's wasm_usb_device_reset says.
void usb_msc_remount(fs_user_mount_t *fs_mount) {
    (void)fs_mount;
}

// (And in CircuitPython 11: the simulated USB drive never takes CIRCUITPY's lock, as a board's USB host does when it has
// the drive writable, so there's none to hold or give back.)
bool usb_msc_holds_lock(fs_user_mount_t *vfs) {
    (void)vfs;
    return false;
}

void usb_msc_release_circuitpy_lock(void) {
}

void usb_disconnect(void) {
    enumerated = false;
}

// (Also CircuitPython's storage module's, built with USB: storage.disable_usb_drive() works in boot.py, before the host
// enumerates the board, and fails after, as on a board.)
bool tud_connected(void) {
    return enumerated;
}

bool tud_task_ext(uint32_t timeout_ms, bool in_isr) {
    (void)timeout_ms;
    (void)in_isr;
    return false;       // (TinyUSB 11.0.1's: true once a tud_task_stop() is done; this port has no USB task to stop)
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

// The USB drive's state (shared-module/storage/__init__.c, built with USB: Makefile's STORAGE_USB_CFLAGS).
extern void storage_usb_set_defaults(void);
extern bool storage_usb_enabled(void);

// The supervisor's string table: the interfaces' names, at the indices the descriptor builders give them
// (usb_desc.c's usb_add_interface_name): a class's custom name, or USB_INTERFACE_NAME, a space, and the class's suffix.
#ifndef USB_INTERFACE_NAME
#define USB_INTERFACE_NAME "CircuitPython"      // (supervisor/supervisor.mk's default)
#endif
#define WASM_USB_MAX_STRINGS 16
static const char *interface_strings[WASM_USB_MAX_STRINGS];
static uint32_t prefixed_interface_strings;

void usb_add_interface_name(uint8_t interface_string_index, const char *custom_name, const char *default_suffix) {
    if (interface_string_index >= WASM_USB_MAX_STRINGS) {
        reset_into_safe_mode(SAFE_MODE_USB_TOO_MANY_INTERFACE_NAMES);
    }
    const char *str = custom_name;
    if (str == NULL) {
        str = default_suffix;
        prefixed_interface_strings |= 1u << interface_string_index;
    } else {
        prefixed_interface_strings &= ~(1u << interface_string_index);
    }
    interface_strings[interface_string_index] = str;
}

void usb_add_interface_string(uint8_t interface_string_index, const char str[]) {
    usb_add_interface_name(interface_string_index, str, NULL);
}

// An interface's name as the host reads it.
const char *wasm_usb_interface_string(uint8_t index) {
    static char name[64];
    if (index >= WASM_USB_MAX_STRINGS || interface_strings[index] == NULL) {
        return NULL;
    }
    if (!(prefixed_interface_strings & (1u << index))) {
        return interface_strings[index];
    }
    snprintf(name, sizeof(name), USB_INTERFACE_NAME " %s", interface_strings[index]);
    return name;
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
    prefixed_interface_strings = 0;
    #if CIRCUITPY_USB_CDC
    if (usb_cdc_console_enabled()) {             // (usb_desc.c: CDC first, the console then data)
        len += usb_cdc_add_descriptor(desc + len, &counts, &string_index, true);
    }
    if (usb_cdc_data_enabled()) {
        len += usb_cdc_add_descriptor(desc + len, &counts, &string_index, false);
    }
    #endif
    // The USB drive, after CDC and before HID (usb_desc.c), as usb_msc_flash.c's usb_msc_add_descriptor counts it: one
    // interface, an IN and an OUT endpoint sharing one number, and its name.  (A second number only #ifdef
    // TUD_ENDPOINT_ONE_DIRECTION_ONLY, which TinyUSB's tusb_mcu.h defines for chips whose endpoint numbers each serve one
    // direction, such as the Spresense's CXD56; none of the simulated chips is one.)
    // (First counted with two numbers, a misreading: the RP2's usb_cdc data then wrongly needed too many endpoints.)
    if (storage_usb_enabled()) {
        counts.current_interface++;
        counts.num_in_endpoints++;
        counts.num_out_endpoints++;
        counts.current_endpoint++;
        usb_add_interface_name(string_index, NULL, "Mass Storage");    // (usb_msc_flash.c's storage_interface_name)
        string_index++;
    }
    #if CIRCUITPY_USB_HID
    // A HID boot device must be interface 0 (usb_desc.c 239-244: hosts expect it there), so nothing before it.
    if (usb_hid_enabled() && usb_hid_boot_device() > 0 && counts.current_interface > 0) {
        reset_into_safe_mode(SAFE_MODE_USB_BOOT_DEVICE_NOT_INTERFACE_ZERO);
    }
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
    // More endpoints than the chip has (usb_desc.c 283-287; the chip's numbers from its real port: chips/<chip>/chip.h).
    if (counts.current_endpoint > CHIP_USB_NUM_ENDPOINT_PAIRS || counts.num_in_endpoints > CHIP_USB_NUM_IN_ENDPOINTS
        || counts.num_out_endpoints > CHIP_USB_NUM_OUT_ENDPOINTS) {
        reset_into_safe_mode(SAFE_MODE_USB_TOO_MANY_ENDPOINTS);
    }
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
    if (!after_boot && !enumerated) {
        storage_usb_set_defaults();             // (usb_set_defaults: the drive on, before boot.py)
    }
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
