// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_hid's USB side: the TinyUSB HID functions CircuitPython's shared module calls (shared-module/usb_hid), and the host
// computer, played by the simulator through the callbacks the module implements, as TinyUSB's device stack would call
// them.  The host finds the HID interfaces in the configuration (class 3) as a host does; a report the module sends goes
// to js (bus.usbHidHost()) and its transfer completes on the host's next millisecond (tud_hid_n_ready false until then,
// as on a board while a report is in flight); the host's output reports (a keyboard's LEDs) reach the module through
// tud_hid_set_report_cb.  Not ready when the host hasn't enumerated the board (on battery: usb_hid's "USB busy").
#include <string.h>
#include "py/mpconfig.h"
#if CIRCUITPY_USB_HID
#include "tusb.h"
#include "supervisor/usb.h"
#include "shared-module/usb_hid/__init__.h"
#include "port/hw_imports.h"
#include "port/usb_device_sim.h"

#define MAX_HID 4
static int hid_itf[MAX_HID];
static int hid_count = 0;
static bool busy[MAX_HID];
static uint32_t reports = 0;

bool tud_hid_n_ready(uint8_t instance) {
    return wasm_usb_device_enumerated() && instance < hid_count && !busy[instance];
}

uint8_t tud_hid_n_get_protocol(uint8_t instance) {
    (void)instance;
    return HID_PROTOCOL_REPORT;
}

uint8_t tud_hid_n_interface_protocol(uint8_t instance) {
    (void)instance;
    return HID_ITF_PROTOCOL_NONE;
}

bool tud_hid_n_report(uint8_t instance, uint8_t report_id, void const *report, uint16_t len) {
    if (!tud_hid_n_ready(instance)) {
        return false;
    }
    hw_usb_hid_report(instance, report_id, report, len);
    busy[instance] = true;
    reports++;
    return true;
}

bool tud_suspended(void) {
    return false;
}

bool tud_remote_wakeup(void) {
    return false;
}

// usb_hid's interfaces in the configuration: HID (class 3) interfaces, in order (TinyUSB's instance numbers).
void wasm_usb_hid_found(const uint8_t *desc, size_t len) {
    hid_count = 0;
    for (size_t i = 0; i + 2 <= len && desc[i] >= 2; i += desc[i]) {
        if (desc[i + 1] == TUSB_DESC_INTERFACE && desc[i] >= 9 && desc[i + 5] == TUSB_CLASS_HID && desc[i + 3] == 0 && hid_count < MAX_HID) {
            busy[hid_count] = false;
            hid_itf[hid_count++] = desc[i + 2];
        }
    }
}

void wasm_usb_hid_reset(void) {
    hid_count = 0;
}

// The host reads an interface's report descriptor (as it does after the configuration): its bytes into buf.
__attribute__((export_name("usb_hid_host_report_descriptor")))
uint32_t wasm_usb_hid_host_report_descriptor(uint32_t instance, uint8_t *buf, uint32_t cap) {
    if (instance >= (uint32_t)hid_count) {
        return 0;
    }
    const uint8_t *d = tud_hid_descriptor_report_cb((uint8_t)instance);
    uint32_t n = usb_hid_report_descriptor_length();
    if (!d || n > cap) {
        return 0;
    }
    memcpy(buf, d, n);
    return n;
}

// The host's view: bits 0-7 the HID interfaces found; *count the reports taken.
__attribute__((export_name("usb_hid_host_state")))
uint32_t wasm_usb_hid_host_state(uint32_t *count) {
    if (count) {
        *count = reports;
    }
    return (uint32_t)hid_count;
}

// Each millisecond of the host's (port/usb_device_sim.c): a report in flight completes; an output report js has for
// the board (a keyboard's LEDs) is delivered as the device stack delivers one, to tud_hid_set_report_cb.
void wasm_usb_hid_host_step(void) {
    for (int i = 0; i < hid_count; i++) {
        busy[i] = false;
    }
    static uint8_t buf[64];
    uint32_t meta = 0;
    uint32_t n = hw_usb_hid_output(buf, sizeof(buf), &meta);      // meta: instance | report_id << 8
    if (n && (meta & 0xff) < (uint32_t)hid_count) {
        tud_hid_set_report_cb((uint8_t)(meta & 0xff), (uint8_t)(meta >> 8), HID_REPORT_TYPE_OUTPUT, buf, (uint16_t)n);
    }
}
#endif
