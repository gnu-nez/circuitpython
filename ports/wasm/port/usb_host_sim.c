// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The simulator's USB host: the TinyUSB host functions CircuitPython's usb.core calls (shared-module/usb/core/
// Device.c), answered by USB device models on the host (js/devices/usb_devices.mjs: real descriptors, HID reports).
// Control and OUT transfers complete at once; an IN transfer the device has nothing for stays pending, as a NAKed
// interrupt endpoint does, and completes from the background task when it has (wasm_usb_host_task); aborting
// removes it (Device.c's timeouts, USBTimeoutError).  Devices are mounted when a Port starts (tuh_mount_cb).
// An isochronous IN endpoint (a microphone's, usb_host_audio) is polled once a 1 ms frame into a ring of records, as
// Pico-PIO-USB with PIO_USB_HOST_ISOCHRONOUS does on the RP2 boards (CIRCUITPY_USB_HOST_ISO_RECORDS); usb_host_bulk's
// streams are polled from the same task (common-hal/usb_host_bulk/InStream.c).
#include <string.h>
#include "py/misc.h"
#include "tusb_config.h"
#include "lib/tinyusb/src/host/usbh.h"
#include "lib/tinyusb/src/class/hid/hid_host.h"
#include "port/hw_imports.h"
#include "supervisor/shared/tick.h"

static bool usbh_inited = false;
static uint8_t usbh_count = 0;
// The root port, as usb.core's Device.bus and usb_host_bulk see it: the RP2's PIO USB host is TinyUSB's port 1
// (CIRCUITPY_USB_HOST_INSTANCE 1); the MAX3421E's, the one it starts (tuh_rhport_init).
static uint8_t usbh_rhport = BOARD_TUH_RHPORT;

// The endpoints opened (tuh_edpt_open): their type and packet size.
typedef struct {
    uint8_t daddr, ep_addr, attributes;
    uint16_t mps;
} edpt_t;
static edpt_t edpts[16];
static uint8_t edpt_count = 0;

#if CIRCUITPY_USB_HOST_ISO_RECORDS
static const edpt_t *edpt_find(uint8_t daddr, uint8_t ep_addr) {
    for (uint8_t i = 0; i < edpt_count; i++) {
        if (edpts[i].daddr == daddr && edpts[i].ep_addr == ep_addr) {
            return &edpts[i];
        }
    }
    return NULL;
}
#endif

typedef struct {
    bool used;
    tuh_xfer_t xfer;
} pending_t;
static pending_t pending[8];

static bool desc(uint8_t daddr, uint8_t type, uint8_t index, uint16_t langid, void *buf, uint16_t len, int32_t *got) {
    int32_t n = hw_usbh_desc(daddr, type, index, langid, buf, len);
    if (got) {
        *got = n;
    }
    return n >= 0;
}

static void finish(tuh_xfer_t *xfer, xfer_result_t result, uint32_t actual) {
    xfer->result = result;
    xfer->actual_len = actual;
    if (xfer->complete_cb) {
        xfer->complete_cb(xfer);
    }
}

// HID interfaces, for TinyUSB's HID host API, which CircuitPython's USB keyboard workflow uses (supervisor/shared/usb/
// host_keyboard.c: a keyboard on the host port types into the console, until a program detaches it, usb.core's
// detach_kernel_driver).  The instance is the interface's number.
typedef struct {
    uint8_t daddr, itf, protocol, ep_in;
    bool armed;
} hid_itf_t;
static hid_itf_t hid_itfs[8];
static uint8_t hid_count = 0;

static hid_itf_t *hid_find(uint8_t daddr, uint8_t itf) {
    for (uint8_t i = 0; i < hid_count; i++) {
        if (hid_itfs[i].daddr == daddr && hid_itfs[i].itf == itf) {
            return &hid_itfs[i];
        }
    }
    return NULL;
}

static void hid_mount(uint8_t daddr) {
    uint8_t cfg[256];
    int32_t n = hw_usbh_desc(daddr, TUSB_DESC_CONFIGURATION, 0, 0, cfg, sizeof(cfg));
    hid_itf_t *cur = NULL;
    for (int32_t i = 0; n > 0 && i + 1 < n && cfg[i] > 0; i += cfg[i]) {
        if (cfg[i + 1] == TUSB_DESC_INTERFACE && i + 7 < n) {
            cur = NULL;
            if (cfg[i + 5] == TUSB_CLASS_HID && hid_count < MP_ARRAY_SIZE(hid_itfs)) {
                cur = &hid_itfs[hid_count++];
                *cur = (hid_itf_t) { .daddr = daddr, .itf = cfg[i + 2], .protocol = cfg[i + 7] };
            }
        } else if (cfg[i + 1] == TUSB_DESC_ENDPOINT && cur != NULL && (cfg[i + 2] & 0x80) && cur->ep_in == 0) {
            cur->ep_in = cfg[i + 2];
        }
    }
    for (uint8_t h = 0; h < hid_count; h++) {
        if (hid_itfs[h].daddr != daddr) {
            continue;
        }
        uint8_t setup[8] = { 0x81, TUSB_REQ_GET_DESCRIPTOR, 0, HID_DESC_TYPE_REPORT, hid_itfs[h].itf, 0, 255, 0 };
        uint8_t report[255];
        int32_t len = hw_usbh_ctrl(daddr, setup, report, sizeof(report));
        tuh_hid_mount_cb(daddr, hid_itfs[h].itf, report, len < 0 ? 0 : (uint16_t)len);
    }
}

uint8_t tuh_hid_interface_protocol(uint8_t daddr, uint8_t idx) {
    hid_itf_t *h = hid_find(daddr, idx);
    return h ? h->protocol : HID_ITF_PROTOCOL_NONE;
}

bool tuh_hid_receive_report(uint8_t daddr, uint8_t idx) {
    hid_itf_t *h = hid_find(daddr, idx);
    if (!h) {
        return false;
    }
    h->armed = true;
    return true;
}

bool tuh_hid_receive_abort(uint8_t daddr, uint8_t idx) {
    hid_itf_t *h = hid_find(daddr, idx);
    if (h) {
        h->armed = false;
    }
    return h != NULL;
}

bool tuh_hid_set_report(uint8_t daddr, uint8_t idx, uint8_t report_id, uint8_t report_type, void *report, uint16_t len) {
    uint8_t setup[8] = { 0x21, HID_REQ_CONTROL_SET_REPORT, report_id, report_type, idx, 0, (uint8_t)len, (uint8_t)(len >> 8) };
    return hw_usbh_ctrl(daddr, setup, report, len) >= 0;
}

// TinyUSB's report-descriptor parser is for non-boot HID devices; the simulated ones are boot devices, so none here.
uint8_t tuh_hid_parse_report_descriptor(tuh_hid_report_info_t *report_info_arr, uint8_t arr_count, uint8_t const *desc_report, uint16_t desc_len) {
    (void)report_info_arr;
    (void)arr_count;
    (void)desc_report;
    (void)desc_len;
    return 0;
}

static void iso_stop(void);

void wasm_usb_host_start(uint8_t rhport) {
    usbh_rhport = rhport;
    #if CIRCUITPY_USB_KEYBOARD_WORKFLOW
    // (Its input buffer, as usb_init does at a board's start: supervisor/shared/usb/usb.c.)
    extern void usb_keyboard_init(void);
    static bool keyboard_inited = false;
    if (!keyboard_inited) {
        usb_keyboard_init();
        keyboard_inited = true;
    }
    #endif
    usbh_inited = true;
    usbh_count = (uint8_t)hw_usbh_count();
    hid_count = 0;
    for (uint8_t d = 1; d <= usbh_count; d++) {
        tuh_mount_cb(d);
        hid_mount(d);
    }
}

void wasm_usb_host_stop(void) {
    for (uint8_t d = 1; d <= usbh_count; d++) {
        tuh_umount_cb(d);
    }
    usbh_inited = false;
    usbh_count = 0;
    memset(pending, 0, sizeof(pending));
    edpt_count = 0;
    iso_stop();
}

#if CIRCUITPY_USB_HOST_ISO_RECORDS
// The isochronous ring (Pico-PIO-USB's pio_usb_host.c, iso_ring_*): records of a little-endian uint16 length and a
// packet's payload, 0xffff (no payload) where packets were lost; the oldest records dropped to make room.  The endpoint
// whose transfer was queued last is polled once a frame, until it doesn't answer for 32 frames (its alternate setting
// 0); a queued transfer gets as many whole records as fit and completes with them.  The ring is the Port's (its
// settings.toml CIRCUITPY_USB_HOST_ISO_BUFFER_SIZE one, or a stream's claimed one, common-hal/usb_host/Port.c).
static uint8_t *iso_ring;               // NULL: no ring
static uint32_t iso_mask, iso_head, iso_count;
static bool iso_lost, iso_polling, iso_has_xfer;
static uint8_t iso_silent, iso_daddr, iso_ep;
static uint16_t iso_mps;
static uint64_t iso_frame;              // the last frame polled (supervisor ms)
static tuh_xfer_t iso_xfer;

static void iso_copy_in(const uint8_t *src, uint32_t len) {
    for (uint32_t i = 0; i < len; i++) {
        iso_ring[(iso_head + iso_count + i) & iso_mask] = src[i];
    }
    iso_count += len;
}

static void iso_copy_out(uint8_t *dst, uint32_t len) {
    for (uint32_t i = 0; i < len; i++) {
        if (dst) {
            dst[i] = iso_ring[(iso_head + i) & iso_mask];
        }
    }
    iso_head = (iso_head + len) & iso_mask;
    iso_count -= len;
}

// The length of the record at the head, its header included.
static uint32_t iso_head_len(void) {
    uint16_t v = iso_ring[iso_head] | (iso_ring[(iso_head + 1) & iso_mask] << 8);
    return v == 0xffff ? 2 : v + 2u;
}

// The oldest record dropped, and a lost marker in its place (unless one is there).
static void iso_drop_oldest(void) {
    if (iso_count < 2 || iso_head_len() > iso_count) {
        iso_count = 0;
        iso_lost = true;
        return;
    }
    if (iso_head_len() == 2) {
        iso_copy_out(NULL, 2);
        if (iso_count < 2 || iso_head_len() > iso_count) {
            iso_count = 0;
            iso_lost = true;
            return;
        }
    }
    iso_copy_out(NULL, iso_head_len());
    iso_head = (iso_head - 2) & iso_mask;
    iso_count += 2;
    iso_ring[iso_head] = 0xff;
    iso_ring[(iso_head + 1) & iso_mask] = 0xff;
}

static void iso_receive(int32_t len, const uint8_t *data) {
    static const uint8_t lost_marker[2] = { 0xff, 0xff };
    if (len < 0) {
        if (++iso_silent >= 32) {
            iso_polling = false;            // the device stopped streaming: a transfer queued now fails
        }
        len = 0;
    } else {
        iso_silent = 0;
    }
    if (iso_lost) {
        while (iso_count + 2 > iso_mask + 1) {
            iso_drop_oldest();
        }
        iso_copy_in(lost_marker, 2);
        iso_lost = false;
    }
    if (len > 0) {
        while (iso_count + 2 + (uint32_t)len > iso_mask + 1) {
            iso_drop_oldest();
        }
        uint8_t header[2] = { (uint8_t)len, (uint8_t)(len >> 8) };
        iso_copy_in(header, 2);
        iso_copy_in(data, (uint32_t)len);
    }
    if (!iso_has_xfer) {
        return;
    }
    // As many whole records as fit in the transfer's buffer.
    while (iso_count >= 2) {
        uint32_t rec = iso_head_len();
        if (rec > iso_count) {
            break;
        }
        if (rec > iso_xfer.buflen) {
            iso_copy_out(NULL, rec);        // it can never fit
            iso_lost = true;
            continue;
        }
        if (iso_xfer.actual_len + rec > iso_xfer.buflen) {
            break;
        }
        iso_copy_out(iso_xfer.buffer + iso_xfer.actual_len, rec);
        iso_xfer.actual_len += rec;
    }
    if (iso_xfer.actual_len > 0) {
        tuh_xfer_t done = iso_xfer;
        iso_has_xfer = false;
        finish(&done, XFER_RESULT_SUCCESS, done.actual_len);
    }
}

// The frames gone by since the last poll, each polled (a frame's packet: hw_usbh_in, -1 when the device doesn't
// answer); a transfer queued for an endpoint no longer polled fails.
static void iso_poll(void) {
    uint64_t now = supervisor_ticks_ms64();
    if (!iso_polling) {
        if (iso_has_xfer) {
            tuh_xfer_t done = iso_xfer;
            iso_has_xfer = false;
            finish(&done, XFER_RESULT_FAILED, 0);
        }
        return;
    }
    uint64_t frames = now - iso_frame;
    iso_frame = now;
    if (frames > 1024) {
        frames = 1024;                      // (older packets would have been dropped from the ring anyway)
        iso_lost = true;
    }
    uint8_t packet[1024];
    for (uint64_t f = 0; f < frames && iso_polling; f++) {
        int32_t n = hw_usbh_in(iso_daddr, iso_ep, packet, iso_mps < sizeof(packet) ? iso_mps : sizeof(packet));
        if (n < -1) {
            iso_polling = false;            // the device is gone
            break;
        }
        iso_receive(n, packet);
    }
}

static void iso_stop(void) {
    iso_polling = false;
    iso_has_xfer = false;
}

// Pico-PIO-USB's pio_usb_host_set_iso_ring: refused while an endpoint is polled into the ring; NULL and 0 for none; a
// power of two of at least 2048 bytes.
bool wasm_usb_host_set_iso_ring(uint8_t *buffer, uint32_t size) {
    if (iso_polling) {
        return false;
    }
    if (buffer == NULL) {
        if (size != 0) {
            return false;
        }
        iso_ring = NULL;
        iso_mask = 0;
        return true;
    }
    if (size < 2048 || (size & (size - 1))) {
        return false;
    }
    iso_ring = buffer;
    iso_mask = size - 1;
    iso_head = 0;
    iso_count = 0;
    iso_lost = false;
    return true;
}

// An isochronous IN transfer queued (with a ring): its endpoint polled from now on, into the ring emptied (a newer
// endpoint takes the ring from an older one, whose transfer fails).
static bool iso_queue(tuh_xfer_t *xfer, const edpt_t *e) {
    if (iso_has_xfer && (iso_daddr != xfer->daddr || iso_ep != xfer->ep_addr)) {
        tuh_xfer_t done = iso_xfer;
        iso_has_xfer = false;
        finish(&done, XFER_RESULT_FAILED, 0);
    }
    if (!iso_polling || iso_daddr != xfer->daddr || iso_ep != xfer->ep_addr) {
        iso_daddr = xfer->daddr;
        iso_ep = xfer->ep_addr;
        iso_mps = e->mps;
        iso_frame = supervisor_ticks_ms64();
        iso_head = 0;
        iso_count = 0;
        iso_lost = false;
        iso_silent = 0;
        iso_polling = true;
    }
    iso_xfer = *xfer;
    iso_xfer.actual_len = 0;
    iso_has_xfer = true;
    return true;
}
#else
static void iso_stop(void) {
}
#endif

// A request that may change or remove the device's endpoints (SET_CONFIGURATION, SET_INTERFACE): the host stops
// polling its isochronous endpoint into the ring first (Pico-PIO-USB's pio_usb_host_send_setup).  (Its bulk streams:
// usb.core stops them itself, shared-module/usb/core/Device.c.)
static void reconfigures(uint8_t daddr, const uint8_t *setup) {
    #if CIRCUITPY_USB_HOST_ISO_RECORDS
    if ((setup[0] & 0x60) == 0 && (setup[1] == TUSB_REQ_SET_CONFIGURATION || setup[1] == TUSB_REQ_SET_INTERFACE) &&
        iso_polling && iso_daddr == daddr) {
        iso_polling = false;
    }
    #else
    (void)daddr;
    (void)setup;
    #endif
}

#if CIRCUITPY_USB_HOST_BULK
void wasm_usb_host_bulk_poll(void);         // common-hal/usb_host_bulk/InStream.c
#endif

// Pending IN transfers: completed when the device has data (a key pressed).
void wasm_usb_host_task(void) {
    #if CIRCUITPY_USB_HOST_ISO_RECORDS
    iso_poll();
    #endif
    #if CIRCUITPY_USB_HOST_BULK
    wasm_usb_host_bulk_poll();
    #endif
    // The keyboard workflow's reports (an armed HID interface), as TinyUSB's HID host delivers them.
    for (uint8_t h = 0; h < hid_count; h++) {
        if (!hid_itfs[h].armed || hid_itfs[h].ep_in == 0) {
            continue;
        }
        uint8_t report[CFG_TUH_HID_EPIN_BUFSIZE];
        int32_t n = hw_usbh_in(hid_itfs[h].daddr, hid_itfs[h].ep_in, report, sizeof(report));
        if (n >= 0) {
            hid_itfs[h].armed = false;
            tuh_hid_report_received_cb(hid_itfs[h].daddr, hid_itfs[h].itf, report, (uint16_t)n);
        }
    }
    #if CIRCUITPY_USB_KEYBOARD_WORKFLOW
    // The workflow's characters into the port's input (port/serial.c), the console's one stream: input() waits for a
    // whole line there (supervisor/micropython.c).  (Ctrl-C was taken by the workflow already, an interrupt.)
    extern uint32_t usb_keyboard_chars_available(void);
    extern char usb_keyboard_read_char(void);
    extern size_t serial_rx_write(const uint8_t *data, size_t len);
    while (usb_keyboard_chars_available() > 0) {
        uint8_t c = (uint8_t)usb_keyboard_read_char();
        serial_rx_write(&c, 1);
    }
    #endif
    for (size_t i = 0; i < MP_ARRAY_SIZE(pending); i++) {
        if (!pending[i].used) {
            continue;
        }
        tuh_xfer_t *x = &pending[i].xfer;
        int32_t n = hw_usbh_in(x->daddr, x->ep_addr, x->buffer, x->buflen);
        if (n == -1) {
            continue;                       // (NAK: nothing yet)
        }
        tuh_xfer_t done = *x;
        pending[i].used = false;
        finish(&done, n < 0 ? XFER_RESULT_STALLED : XFER_RESULT_SUCCESS, n < 0 ? 0 : (uint32_t)n);
    }
}

bool tuh_inited(void) {
    return usbh_inited;
}

// (TinyUSB's tuh_ready and tuh_suspended are inline: tuh_ready is mounted and not suspended.)
bool tuh_mounted(uint8_t daddr) {
    return usbh_inited && daddr >= 1 && daddr <= usbh_count;
}

bool tuh_descriptor_get_device_local(uint8_t daddr, tusb_desc_device_t *desc_device) {
    return tuh_ready(daddr) && desc(daddr, TUSB_DESC_DEVICE, 0, 0, desc_device, sizeof(tusb_desc_device_t), NULL);
}

bool tuh_vid_pid_get(uint8_t daddr, uint16_t *vid, uint16_t *pid) {
    tusb_desc_device_t d;
    if (!tuh_descriptor_get_device_local(daddr, &d)) {
        return false;
    }
    *vid = d.idVendor;
    *pid = d.idProduct;
    return true;
}

static bool desc_xfer(uint8_t daddr, uint8_t type, uint8_t index, uint16_t langid, void *buffer, uint16_t len,
    tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    if (!tuh_ready(daddr)) {
        return false;
    }
    int32_t got;
    bool ok = desc(daddr, type, index, langid, buffer, len, &got);
    tuh_xfer_t x = { .daddr = daddr, .ep_addr = 0, .buflen = len, .buffer = buffer, .complete_cb = complete_cb, .user_data = user_data };
    finish(&x, ok ? XFER_RESULT_SUCCESS : XFER_RESULT_STALLED, ok ? (uint32_t)got : 0);
    return true;
}

bool tuh_descriptor_get_configuration(uint8_t daddr, uint8_t index, void *buffer, uint16_t len, tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    return desc_xfer(daddr, TUSB_DESC_CONFIGURATION, index, 0, buffer, len, complete_cb, user_data);
}

bool tuh_descriptor_get_string(uint8_t daddr, uint8_t index, uint16_t language_id, void *buffer, uint16_t len, tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    return desc_xfer(daddr, TUSB_DESC_STRING, index, language_id, buffer, len, complete_cb, user_data);
}

static bool string_by_field(uint8_t daddr, uint8_t field, uint16_t language_id, void *buffer, uint16_t len, tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    tusb_desc_device_t d;
    if (!tuh_descriptor_get_device_local(daddr, &d)) {
        return false;
    }
    uint8_t index = field == 0 ? d.iManufacturer : field == 1 ? d.iProduct : d.iSerialNumber;
    if (index == 0) {
        return false;
    }
    return tuh_descriptor_get_string(daddr, index, language_id, buffer, len, complete_cb, user_data);
}

bool tuh_descriptor_get_manufacturer_string(uint8_t daddr, uint16_t language_id, void *buffer, uint16_t len, tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    return string_by_field(daddr, 0, language_id, buffer, len, complete_cb, user_data);
}

bool tuh_descriptor_get_product_string(uint8_t daddr, uint16_t language_id, void *buffer, uint16_t len, tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    return string_by_field(daddr, 1, language_id, buffer, len, complete_cb, user_data);
}

bool tuh_descriptor_get_serial_string(uint8_t daddr, uint16_t language_id, void *buffer, uint16_t len, tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    return string_by_field(daddr, 2, language_id, buffer, len, complete_cb, user_data);
}

bool tuh_bus_info_get(uint8_t daddr, tuh_bus_info_t *bus_info) {
    if (!tuh_ready(daddr)) {
        return false;
    }
    memset(bus_info, 0, sizeof(*bus_info));
    bus_info->rhport = usbh_rhport;
    bus_info->speed = TUSB_SPEED_FULL;          // (PIO USB and the MAX3421E: full speed)
    return true;
}

bool tuh_edpt_open(uint8_t daddr, tusb_desc_endpoint_t const *desc_ep) {
    if (!tuh_ready(daddr)) {
        return false;
    }
    edpt_t e = { .daddr = daddr, .ep_addr = desc_ep->bEndpointAddress, .attributes = desc_ep->bmAttributes.xfer,
                 .mps = tu_edpt_packet_size(desc_ep) };
    for (uint8_t i = 0; i < edpt_count; i++) {
        if (edpts[i].daddr == daddr && edpts[i].ep_addr == e.ep_addr) {
            edpts[i] = e;
            return true;
        }
    }
    if (edpt_count < MP_ARRAY_SIZE(edpts)) {
        edpts[edpt_count++] = e;
    }
    return true;
}

bool tuh_edpt_close(uint8_t daddr, uint8_t ep_addr) {
    tuh_edpt_abort_xfer(daddr, ep_addr);
    return true;
}

bool tuh_edpt_abort_xfer(uint8_t daddr, uint8_t ep_addr) {
    bool any = false;
    #if CIRCUITPY_USB_HOST_ISO_RECORDS
    if (iso_has_xfer && iso_daddr == daddr && iso_ep == ep_addr) {
        iso_has_xfer = false;               // (the endpoint is still polled into the ring)
        any = true;
    }
    #endif
    for (size_t i = 0; i < MP_ARRAY_SIZE(pending); i++) {
        if (pending[i].used && pending[i].xfer.daddr == daddr && pending[i].xfer.ep_addr == ep_addr) {
            pending[i].used = false;
            any = true;
        }
    }
    return any;
}

bool tuh_edpt_xfer(tuh_xfer_t *xfer) {
    if (!tuh_ready(xfer->daddr)) {
        return false;
    }
    if (tu_edpt_dir(xfer->ep_addr) == TUSB_DIR_OUT) {
        int32_t n = hw_usbh_out(xfer->daddr, xfer->ep_addr, xfer->buffer, xfer->buflen);
        finish(xfer, n < 0 ? XFER_RESULT_STALLED : XFER_RESULT_SUCCESS, n < 0 ? 0 : (uint32_t)n);
        return true;
    }
    #if CIRCUITPY_USB_HOST_ISO_RECORDS
    const edpt_t *e = edpt_find(xfer->daddr, xfer->ep_addr);
    if (e != NULL && e->attributes == TUSB_XFER_ISOCHRONOUS && iso_ring != NULL) {
        return iso_queue(xfer, e);
    }
    #endif
    int32_t n = hw_usbh_in(xfer->daddr, xfer->ep_addr, xfer->buffer, xfer->buflen);
    if (n != -1) {
        finish(xfer, n < 0 ? XFER_RESULT_STALLED : XFER_RESULT_SUCCESS, n < 0 ? 0 : (uint32_t)n);
        return true;
    }
    for (size_t i = 0; i < MP_ARRAY_SIZE(pending); i++) {
        if (!pending[i].used) {
            pending[i].used = true;
            pending[i].xfer = *xfer;
            return true;
        }
    }
    return false;
}

// TinyUSB's host entry points as CircuitPython's max3421e shared module calls them (shared-module/max3421e: its
// chip's driver, TinyUSB's hcd_max3421.c, is what the simulator's layer stands for): tuh_init (inline) starts the host,
// tuh_task (inline) runs its task, the interrupt handler has no chip interrupt to serve.
bool tuh_rhport_init(uint8_t rhport, const tusb_rhport_init_t *rh_init) {
    (void)rh_init;
    wasm_usb_host_start(rhport);
    return true;
}

bool tuh_deinit(uint8_t rhport) {
    (void)rhport;
    wasm_usb_host_stop();
    return true;
}

bool tuh_configure(uint8_t rhport, uint32_t cfg_id, const void *cfg_param) {
    (void)rhport;
    (void)cfg_id;
    (void)cfg_param;
    return true;
}

bool tuh_task_ext(uint32_t timeout_ms, bool in_isr) {
    (void)timeout_ms;
    (void)in_isr;
    wasm_usb_host_task();
    return false;       // (TinyUSB 11.0.1's: true once a tuh_task_stop() is done; this port has no USB task to stop)
}

void hcd_int_handler(uint8_t rhport, bool in_isr) {
    (void)rhport;
    (void)in_isr;
}

bool tuh_configuration_set(uint8_t daddr, uint8_t config_num, tuh_xfer_cb_t complete_cb, uintptr_t user_data) {
    if (!tuh_ready(daddr)) {
        return false;
    }
    uint8_t setup[8] = { 0x00, TUSB_REQ_SET_CONFIGURATION, config_num, 0, 0, 0, 0, 0 };
    reconfigures(daddr, setup);
    int32_t n = hw_usbh_ctrl(daddr, setup, NULL, 0);
    tuh_xfer_t x = { .daddr = daddr, .ep_addr = 0, .complete_cb = complete_cb, .user_data = user_data };
    finish(&x, n < 0 ? XFER_RESULT_STALLED : XFER_RESULT_SUCCESS, 0);
    return true;
}

bool tuh_control_xfer(tuh_xfer_t *xfer) {
    if (!tuh_ready(xfer->daddr)) {
        return false;
    }
    if (xfer->setup) {
        reconfigures(xfer->daddr, (const uint8_t *)xfer->setup);
    }
    int32_t n = hw_usbh_ctrl(xfer->daddr, (const uint8_t *)xfer->setup, xfer->buffer,
        xfer->setup ? xfer->setup->wLength : 0);
    finish(xfer, n < 0 ? XFER_RESULT_STALLED : XFER_RESULT_SUCCESS, n < 0 ? 0 : (uint32_t)n);
    return true;
}
