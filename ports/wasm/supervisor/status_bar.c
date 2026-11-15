// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/status_bar.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT

// Port-local status bar for WASM.
//
// Adapted from supervisor/shared/status_bar.c.
// Same interface (status_bar.h), WASM-specific changes:
//   - No BLE, USB keyboard, or web workflow status
//   - Uses our port-local serial_write for output
//   - Background callback queues updates for lazy rendering
//
// The status bar writes an OSC terminal title sequence that the
// supervisor terminal renders in its top row.

#include <stdbool.h>
#include "genhdr/mpversion.h"
#include "py/mpconfig.h"
#include "supervisor/background_callback.h"
#include "supervisor/shared/serial.h"
#include "supervisor/shared/status_bar.h"
#include "shared-bindings/supervisor/__init__.h"
#include "shared-bindings/supervisor/StatusBar.h"

static background_callback_t status_bar_background_cb;
static bool _forced_dirty = false;
static bool _suspended = false;

/* ------------------------------------------------------------------ */
/* Status bar rendering                                                */
/* ------------------------------------------------------------------ */

/* supervisor_execution_status() — provided by supervisor.c */
extern void supervisor_execution_status(void);

// supervisor.status_bar.console and .display, as CircuitPython's own status bar honours them
// (supervisor/shared/status_bar.c): the title goes only where the program has left it on.
static void status_bar_write(bool with_text) {
    bool was_console = serial_console_write_disable(
        !shared_module_supervisor_status_bar_get_console(&shared_module_supervisor_status_bar_obj));
    bool was_display = serial_display_write_disable(
        !shared_module_supervisor_status_bar_get_display(&shared_module_supervisor_status_bar_obj));
    /* OSC title sequence: ESC ] 0 ; <text> ESC \ */
    serial_write("\x1b" "]0;");
    if (with_text) {
        supervisor_execution_status();
        serial_write(" | ");
        serial_write(MICROPY_GIT_TAG);
    }
    serial_write("\x1b" "\\");
    serial_console_write_disable(was_console);
    serial_display_write_disable(was_display);
}

void supervisor_status_bar_clear(void) {
    if (!_suspended) {
        status_bar_write(false);
    }
}

void supervisor_status_bar_update(void) {
    if (_suspended) {
        supervisor_status_bar_request_update(true);
        return;
    }
    _forced_dirty = false;
    status_bar_write(true);
}

/* ------------------------------------------------------------------ */
/* Background callback — lazy update                                   */
/* ------------------------------------------------------------------ */

static void status_bar_background(void *data) {
    (void)data;
    if (_suspended) {
        return;
    }
    if (_forced_dirty) {
        supervisor_status_bar_update();
    }
}

/* ------------------------------------------------------------------ */
/* Public interface                                                    */
/* ------------------------------------------------------------------ */

void supervisor_status_bar_start(void) {
    supervisor_status_bar_request_update(true);
}

void supervisor_status_bar_request_update(bool force_dirty) {
    if (force_dirty) {
        _forced_dirty = true;
    }
    background_callback_add_core(&status_bar_background_cb);
}

void supervisor_status_bar_suspend(void) {
    _suspended = true;
}

void supervisor_status_bar_resume(void) {
    _suspended = false;
    supervisor_status_bar_request_update(false);
}

void supervisor_status_bar_init(void) {
    status_bar_background_cb.fun = status_bar_background;
    status_bar_background_cb.data = NULL;
    // supervisor.status_bar: console and display on, as a board starts.  Once, at power-on: this
    // runs again with every fresh VM, and what boot.py set must reach code.py, as on a board.
    static bool set_up;
    if (!set_up) {
        set_up = true;
        shared_module_supervisor_status_bar_init(&shared_module_supervisor_status_bar_obj);
    }
}
