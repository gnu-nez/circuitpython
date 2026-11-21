// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// rgbmatrix's port hooks for the simulator (the RP2 port's four: a timer allocated, enabled, disabled, freed).  The
// timer is Protomatter's row interrupt on a board; here it never fires (shims/protomatter/wasm_arch.h), and enabling
// it tells the host where the framebuffer is (the HUB75 panel part shows it, quantised to the bit depth): the shared
// module allocates the framebuffer before it enables the timer; disabling it (paused, deinit) darkens the panel.
#include "common-hal/rgbmatrix/RGBMatrix.h"
#include "port/hw_imports.h"

static rgbmatrix_rgbmatrix_obj_t *active_matrix = NULL;

// Protomatter's timer started or stopped (shims/protomatter/wasm_arch.h): the panel shows the framebuffer only while
// it runs (paused: stopped, dark).
void wasm_rgbmatrix_running(int on) {
    hw_rgbmatrix_running(on);
}

void *common_hal_rgbmatrix_timer_allocate(rgbmatrix_rgbmatrix_obj_t *self) {
    active_matrix = self;
    return self;
}

void common_hal_rgbmatrix_timer_enable(void *ptr) {
    rgbmatrix_rgbmatrix_obj_t *self = ptr;
    if (self != NULL && self->bufinfo.buf != NULL) {
        hw_rgbmatrix_open(self->bufinfo.buf, self->width, self->bufinfo.len, self->bit_depth);
    }
}

void common_hal_rgbmatrix_timer_disable(void *ptr) {
    (void)ptr;
    hw_rgbmatrix_close();
}

void common_hal_rgbmatrix_timer_free(void *ptr) {
    if (ptr == active_matrix) {
        active_matrix = NULL;
    }
    hw_rgbmatrix_close();
}

// Protomatter's _PM_swapbuffer_maybe (double-buffered) marks a swap due and spins until the row interrupt performs it
// at the end of a frame; the simulator's timer never fires, so it would spin for ever.  The shared module's call is
// routed here (the linker's --wrap): the swap done as the interrupt does it at a frame's end (lib/protomatter/src/
// core.c, _PM_row_handler: the active buffer flipped, nothing left due, the frame counted), and the caller goes on.
void __wrap__PM_swapbuffer_maybe(Protomatter_core *core) {
    if (core->doubleBuffer) {
        core->activeBuffer = 1 - core->activeBuffer;
        core->swapBuffers = 0;
        core->frameCount++;
    }
}
