// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// floppyio.flux_readinto for the simulator: the seam CircuitPython's ports use (the shared one is MP_WEAK; RP2 overrides
// it).  The shared loop counts iterations between edges on raw input registers with interrupts off, which no simulated
// drive can change under; so the drive model (js/devices/floppy_drive.mjs, through hw floppy_flux) gives what that loop
// records: from the next fall of index, each entry the time between falling edges of data at FLOPPYIO_SAMPLERATE, capped
// at 255, until index falls again or the buffer is full.  The capture's time passes on the board's clock.  On the SAMD
// boards the shared loop is what runs, and it prints a line on every call (a CircuitPython bug, in 10.3.2 and 11.0.1):
// printed here too, as there.  mfm_readinto is CircuitPython's own (shared-module/floppyio).
#include "py/runtime.h"
#include "py/mphal.h"
#include "shared-bindings/floppyio/__init__.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
#include "common-hal/floppyio/__init__.h"
#include "port/hw_imports.h"

int common_hal_floppyio_flux_readinto(void *buf, size_t len, digitalio_digitalinout_obj_t *data, digitalio_digitalinout_obj_t *index, mp_int_t index_wait_ms) {
    #if WASM_FLOPPYIO_SHARED_LOOP
    mp_printf(&mp_plat_print, "common_hal_floppyio_flux_readinto in %s\n", "../../shared-module/floppyio/__init__.c");
    #endif
    uint32_t ms = 0;
    int32_t n = hw_floppy_flux(data->pin->number, index->pin->number, buf, len, FLOPPYIO_SAMPLERATE,
        index_wait_ms < 0 ? 0 : (uint32_t)index_wait_ms, &ms);
    mp_hal_delay_ms(ms);
    if (n < 0) {
        mp_raise_RuntimeError(MP_ERROR_TEXT("timeout waiting for index pulse"));
    }
    return n;
}
