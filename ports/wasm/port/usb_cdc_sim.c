// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// usb_cdc's USB side: the TinyUSB CDC functions CircuitPython's shared module calls (shared-module/usb_cdc), with the
// host computer played by the simulator.  The instances as the module numbers them (common_hal_usb_cdc_enable): the
// console 0 when enabled, data the next.  The console's instance is the port's own serial path (port/port_serial.c:
// what the page's terminal shows and types), so print(), usb_cdc.console.write() and the REPL are one stream in order,
// as on a board where they're one CDC interface; data is a second stream to js (bus.usbCdcHost()), connected (DTR) as
// a terminal program opening it sets it.  The console's terminal is the page's, always open.
#include <string.h>
#include "py/mpconfig.h"
#if CIRCUITPY_USB_CDC
#include "tusb.h"
#include "supervisor/usb.h"
#include "shared-module/usb_cdc/__init__.h"
#include "port/hw_imports.h"
#include "port/usb_device_sim.h"

extern bool port_serial_connected(void);
extern uint32_t port_serial_bytes_available(void);
extern char port_serial_read(void);
extern void port_serial_write_substring(const char *text, uint32_t length);

#define DATA_RX 512
static uint8_t data_rx[DATA_RX];
static uint32_t data_head = 0, data_count = 0;
static bool data_dtr = false;
static uint32_t data_out = 0;

static bool is_console(uint8_t itf) {
    return usb_cdc_console_enabled() && itf == 0;
}

bool tud_cdc_n_connected(uint8_t itf) {
    if (!wasm_usb_device_enumerated()) {
        return false;
    }
    return is_console(itf) ? port_serial_connected() : data_dtr;
}

uint32_t tud_cdc_n_available(uint8_t itf) {
    return is_console(itf) ? port_serial_bytes_available() : data_count;
}

uint32_t tud_cdc_n_read(uint8_t itf, void *buffer, uint32_t bufsize) {
    uint8_t *b = buffer;
    uint32_t n = 0;
    if (is_console(itf)) {
        while (n < bufsize && port_serial_bytes_available()) {
            b[n++] = (uint8_t)port_serial_read();
        }
        return n;
    }
    while (n < bufsize && data_count) {
        b[n++] = data_rx[data_head];
        data_head = (data_head + 1) % DATA_RX;
        data_count--;
    }
    return n;
}

void tud_cdc_n_read_flush(uint8_t itf) {
    if (is_console(itf)) {
        while (port_serial_bytes_available()) {
            (void)port_serial_read();
        }
    } else {
        data_count = 0;
    }
}

uint32_t tud_cdc_n_write(uint8_t itf, void const *buffer, uint32_t bufsize) {
    if (!wasm_usb_device_enumerated()) {
        return 0;
    }
    if (is_console(itf)) {
        port_serial_write_substring(buffer, bufsize);
    } else {
        hw_usb_cdc_data(buffer, bufsize);
        data_out += bufsize;
    }
    return bufsize;
}

uint32_t tud_cdc_n_write_available(uint8_t itf) {
    (void)itf;
    return wasm_usb_device_enumerated() ? CFG_TUD_CDC_TX_BUFSIZE : 0;   // (the host takes each write at once)
}

uint32_t tud_cdc_n_write_flush(uint8_t itf) {
    (void)itf;
    return 0;
}

bool tud_cdc_n_write_clear(uint8_t itf) {
    (void)itf;
    return true;
}

void wasm_usb_cdc_reset(void) {
    data_count = 0;
    data_dtr = false;
}

// The host's view: bit 0 console enabled, bit 1 data enabled, bit 2 data's DTR; *count the bytes data sent.
__attribute__((export_name("usb_cdc_host_state")))
uint32_t wasm_usb_cdc_host_state(uint32_t *count) {
    if (count) {
        *count = data_out;
    }
    return (usb_cdc_console_enabled() ? 1 : 0) | (usb_cdc_data_enabled() ? 2 : 0) | (data_dtr ? 4 : 0);
}

// Each millisecond of the host's: data's DTR as its terminal has it, and what it sends, into the endpoint's FIFO.
void wasm_usb_cdc_host_step(void) {
    uint8_t buf[64];
    uint32_t flags = 0;
    uint32_t n = hw_usb_cdc_take(buf, sizeof(buf) < DATA_RX - data_count ? sizeof(buf) : DATA_RX - data_count, &flags);
    data_dtr = (flags & 1) != 0;
    for (uint32_t i = 0; i < n; i++) {
        data_rx[(data_head + data_count) % DATA_RX] = buf[i];
        data_count++;
    }
}
#endif
