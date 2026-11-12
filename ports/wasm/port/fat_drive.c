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
static bool _watch_armed, _usb_writable_at_start;

// At each boot the USB host has the drive again (before boot.py).
void wasm_drive_reset_owner(void) {
    _watch_armed = false;                // a reset gives the drive back: no remount (the next program re-arms it)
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

// storage.remount() outside boot.py: CircuitPython refuses it only when built with its USB stack
// (its MSC lock, blockdev_lock); this port has none, so CircuitPython's own storage allows it, as
// on a board without USB.  The port says once what a board with USB connected would do.

// A program's VM starts (before boot.py, and again before code.py): note who has the drive.
void wasm_fat_program_starts(void) {
    fs_user_mount_t *v = filesystem_circuitpy();
    _usb_writable_at_start = v && (v->blockdev.flags & MP_BLOCKDEV_FLAG_USB_WRITABLE);
    _watch_armed = true;
}

// Since then: has anything but boot.py (code.py, the REPL) remounted the drive?  While boot.py runs
// (its output being captured for boot_out.txt), its changes are where they belong: they become the
// owner to compare with.
extern vstr_t *wasm_boot_output;     // supervisor/micropython.c: set while boot.py runs
void wasm_fat_watch_remount(void) {
    fs_user_mount_t *v = filesystem_circuitpy();
    if (!_watch_armed || _shared || !v) {
        return;
    }
    // The owner bit itself (filesystem_is_writable_by_usb also says yes while boot.py ignores the
    // write protection).
    bool usb_writable = (v->blockdev.flags & MP_BLOCKDEV_FLAG_USB_WRITABLE) != 0;
    if (wasm_boot_output != NULL) {
        _usb_writable_at_start = usb_writable;
        return;
    }
    if (usb_writable == _usb_writable_at_start) {
        return;
    }
    _watch_armed = false;
    mp_printf(&mp_plat_print, "\n[sim] storage.remount() outside boot.py: allowed here, but a board with USB "
        "connected refuses it (RuntimeError: Cannot remount path when visible via USB.)\n");
}

// For the host: may code write CIRCUITPY now (so the host may not)?
__attribute__((export_name("cp_drive_code_writable")))
int cp_drive_code_writable(void) {
    return wasm_drive_code_owns() && !_shared;
}

#endif // WASM_FAT_DRIVE
