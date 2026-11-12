// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/fat_drive.c — with WASM_FAT_DRIVE=1, who writes CIRCUITPY, on CircuitPython's own flags
// (supervisor/shared/filesystem.c), as on a board: the USB host (writable by USB) until boot.py's
// storage.remount("/", readonly=False) gives it to code; "shared" (the page's choice, both may
// write) is CircuitPython's concurrent write protection turned off.

#if WASM_FAT_DRIVE

#include "py/runtime.h"
#include "extmod/vfs.h"
#include "supervisor/filesystem.h"

static bool _shared;

// At each boot the USB host has the drive again (before boot.py).
void wasm_drive_reset_owner(void) {
    filesystem_set_internal_writable_by_usb(true);
    filesystem_set_internal_concurrent_write_protection(!_shared);
}

bool wasm_drive_code_owns(void) {
    fs_user_mount_t *v = filesystem_circuitpy();
    return v && !filesystem_is_writable_by_usb(v);
}

bool wasm_drive_shared(void) {
    return _shared;
}

// The root mount (CIRCUITPY), or MP_OBJ_NULL.
mp_obj_t wasm_circuitpy_vfs(void) {
    for (mp_vfs_mount_t *vfs = MP_STATE_VM(vfs_mount_table); vfs != NULL; vfs = vfs->next) {
        if (vfs->len == 1 && vfs->str[0] == '/') {
            return vfs->obj;
        }
    }
    return MP_OBJ_NULL;
}

// The host: share the drive (1) or not (0, as on a board), from now on.
__attribute__((export_name("cp_drive_set_shared")))
void cp_drive_set_shared(int shared) {
    _shared = shared != 0;
    filesystem_set_internal_concurrent_write_protection(!_shared);
}

// For the host: may code write CIRCUITPY now (so the host may not)?
__attribute__((export_name("cp_drive_code_writable")))
int cp_drive_code_writable(void) {
    return wasm_drive_code_owns() && !_shared;
}

#endif // WASM_FAT_DRIVE
