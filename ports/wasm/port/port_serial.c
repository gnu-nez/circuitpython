// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on CircuitPython port conventions (ports/raspberrypi/, ports/atmel-samd/)
// SPDX-FileCopyrightText: Contributions by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/port_serial.c — Port serial channel via port_mem ring buffers.
//
// Implements the port_serial_*() weak functions declared in
// supervisor/shared/serial.h.  The upstream multiplexer calls these
// alongside USB CDC, BLE, WebSocket, etc.  For our port, the ring
// buffers in port_mem ARE the serial connection — JS writes to
// serial_rx (keystrokes), C reads from it; C writes to serial_tx
// (REPL output), JS reads from it.
//
// Design refs:
//   design/io-channels.md       (unified bus model)
//   design/packet-protocol.md   (per-frame data contract)
//   design/workflow-analog.md   (USB analog)

#include "supervisor/shared/serial.h"
#include "port/serial.h"
#include "port/port_memory.h"

// (No port_serial_early_init: the rings are part of port_mem and ready from the start.  port_serial_init, which
// serial_init calls as the workflows start (supervisor/shared/workflow.c), has nothing to set up either.)
void port_serial_init(void) {
}

// The page's terminal plays the host's USB serial terminal on the console's CDC interface; with usb_cdc's console off
// (boot.py's usb_cdc.enable(console=False)) a board's USB serial shows nothing of the REPL and takes nothing typed, as
// supervisor/shared/serial.c skips the CDC there (its other outputs, a display's terminal, are its own).
#if CIRCUITPY_USB_CDC
#include "shared-module/usb_cdc/__init__.h"
#define USB_CONSOLE_OFF (!usb_cdc_console_enabled())
#else
#define USB_CONSOLE_OFF (0)
#endif

bool port_serial_connected(void) {
    if (USB_CONSOLE_OFF) {
        return false;
    }
    // The JS host is always present.  On a real board this would
    // check USB cable state; for us, if WASM is running then JS
    // is connected.
    return true;
}

uint32_t port_serial_bytes_available(void) {
    if (USB_CONSOLE_OFF) {
        return 0;
    }
    return (uint32_t)serial_rx_available();
}

char port_serial_read(void) {
    uint8_t c;
    size_t n = serial_rx_read(&c, 1);
    if (n == 0) {
        return -1;
    }
    // Convert \n to \r for readline compatibility.
    // The upstream REPL expects \r as the line terminator.
    if (c == '\n') {
        c = '\r';
    }
    return (char)c;
}

void port_serial_write_substring(const char *text, uint32_t length) {
    if (USB_CONSOLE_OFF) {
        return;
    }
    serial_tx_write((const uint8_t *)text, length);
}
