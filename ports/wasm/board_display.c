// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/board_display.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT

// board_display.c — Initialize the WASM framebuffer display
//
// Creates a FramebufferDisplay backed by the WasmFramebuffer and makes it
// supervisor.runtime.display.  The supervisor then creates a terminalio
// terminal on it, with the Blinka logo and the built-in font.

#include "board_display.h"
#include "wasm_framebuffer.h"

#include "py/runtime.h"
#include "shared-bindings/framebufferio/FramebufferDisplay.h"
#include "shared-module/displayio/__init__.h"
#include "shared-module/displayio/lifetime.h"
#include "shared-bindings/supervisor/Runtime.h"
#include "supervisor/shared/display.h"

// The default board's built-in display, for a board without a board.c of its own
// (variants/browser/mpconfigvariant.mk).  (board_deinit's default is in supervisor/stubs.c.)  As a board's
// built-in display in CircuitPython 11 (picodvi_autoconstruct, the MagTag's board.c): its bus, here the
// framebuffer, and the display are static, made once as the chip starts, and outlive each VM; the display
// becomes supervisor.runtime.display.
framebufferio_framebufferdisplay_obj_t board_display;

void board_init(void) {
    wasm_framebuffer_obj_t *fb = displayio_native_init(&wasm_framebuffer_instance, &wasm_framebuffer_type, 0, MP_OBJ_NULL, true);
    if (fb == NULL) {
        return;
    }
    wasm_framebuffer_init();            // its size and buffer, cleared to black
    displayio_register(MP_OBJ_FROM_PTR(fb));

    framebufferio_framebufferdisplay_obj_t *display = displayio_native_init(&board_display,
        &framebufferio_framebufferdisplay_type, 0, MP_OBJ_FROM_PTR(fb), true);
    if (display == NULL) {
        return;
    }
    // (The construction starts the terminal: supervisor_start_terminal, with the built-in font and Blinka.)
    common_hal_framebufferio_framebufferdisplay_construct(display, MP_OBJ_FROM_PTR(fb), 0, true);
    common_hal_supervisor_runtime_set_display(MP_OBJ_FROM_PTR(display), false);

    // The scroll area's top_left_y back to 0, so text starts at the top: the Terminal constructor sets it to 1
    // for its ring buffer, which on an empty terminal puts the first line at the bottom.
    extern displayio_tilegrid_t supervisor_terminal_scroll_area_text_grid;
    common_hal_displayio_tilegrid_set_top_left(&supervisor_terminal_scroll_area_text_grid, 0, 0);
}

__attribute__((export_name("cp_display_refresh")))
void board_display_refresh(void) {
    // Force a manual refresh of the primary display, bypassing the
    // native_ms_per_frame rate limit. Called after terminal writes
    // to ensure the framebuffer is updated immediately.
    // Only the default board's framebuffer display refreshes this way, while it's the primary display.
    if (displayio_primary_display_native() == MP_OBJ_FROM_PTR(&board_display)) {
        common_hal_framebufferio_framebufferdisplay_refresh(&board_display, 0, 0);
    }
}
