// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/os/__init__.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// common-hal/os — WASM port-specific functions
//
// Only the functions NOT provided by shared-module/os/__init__.c.
// The shared-module handles chdir, getcwd, listdir, mkdir, remove,
// rename, rmdir, stat via mp_vfs_* calls.

#include <fcntl.h>
#include <unistd.h>
#include <string.h>

#include "py/runtime.h"
#include "shared-bindings/os/__init__.h"
#include "port/constants.h"         // the chip's chip.h

// os.urandom(): the chip's hardware random source, which is the host's here (port/wasi_mphal.c).
// A chip without one (WASM_CHIP_NO_TRNG in its chips/<chip>/chip.h: the SAMD21) has none here
// either: os.urandom() raises NotImplementedError, as on that board.
bool wasm_host_random(uint8_t *buf, size_t n);

bool common_hal_os_urandom(uint8_t *buffer, mp_uint_t length) {
    #ifdef WASM_CHIP_NO_TRNG
    (void)buffer;
    (void)length;
    return false;
    #else
    return wasm_host_random(buffer, length);
    #endif
}

// (os.getenv() reads settings.toml from the FAT drive: supervisor/shared/settings.c, in every
// build.)
