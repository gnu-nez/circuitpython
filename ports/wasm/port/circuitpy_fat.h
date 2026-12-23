// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// CIRCUITPY's FAT mount.  CircuitPython 11's filesystem_circuitpy() gives a supervisor_vfs_t, a union of a FAT
// mount (fs_user_mount_t) and, on littlefs builds, a littlefs one; this port's CIRCUITPY is FAT, read as main.c
// reads it.

#pragma once

#include "supervisor/filesystem.h"

static inline fs_user_mount_t *circuitpy_fat(void) {
    supervisor_vfs_t *vfs = filesystem_circuitpy();
    return vfs == NULL ? NULL : &vfs->fat;
}
