// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/storage/__init__.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// common-hal/storage/__init__.c — WASM storage module.
//
// On real boards, the storage module manages the CIRCUITPY FatFS drive
// and its USB-writable / Python-writable state.  On WASM, the filesystem
// is VfsPosix over WASI (backed by wasi-memfs.js + IndexedDB), so:
//
//   - CIRCUITPY ("/") is shared with a USB host, as on a board: at each boot the
//     host (the page, MCP) may write it and code may not; boot.py's
//     storage.remount("/", readonly=False) gives it to code (and the host then
//     can't write); remount anywhere else raises, as with USB connected
//   - mount/umount work via the standard mp_vfs layer
//   - erase_filesystem clears /CIRCUITPY and soft-reboots
//   - USB drive enable/disable always return False

#include <string.h>

#include "extmod/vfs.h"
#include "extmod/vfs_posix.h"
#include "port/port_memory.h"
#include "port/port_step.h"
#include "py/mperrno.h"
#include "py/obj.h"
#include "py/runtime.h"
#include "shared-bindings/os/__init__.h"
#include "shared-bindings/storage/__init__.h"

// ──────────────────────────────────────────────────────────────────────
// mount / umount / getmount
// ──────────────────────────────────────────────────────────────────────

void common_hal_storage_mount(mp_obj_t vfs_obj, const char *mount_path,
                              bool readonly) {
    const char *abs_mount_path = common_hal_os_path_abspath(mount_path);

    mp_vfs_mount_t *vfs = m_new_obj(mp_vfs_mount_t);
    vfs->str = abs_mount_path;
    vfs->len = strlen(abs_mount_path);
    vfs->obj = vfs_obj;
    vfs->next = NULL;

    // Check mount point exists (skip for "/").
    if (strcmp(vfs->str, "/") != 0) {
        nlr_buf_t nlr;
        if (nlr_push(&nlr) == 0) {
            mp_obj_t stat = common_hal_os_stat(abs_mount_path);
            nlr_pop();
            mp_obj_tuple_t *t = MP_OBJ_TO_PTR(stat);
            if ((MP_OBJ_SMALL_INT_VALUE(t->items[0]) & MP_S_IFDIR) == 0) {
                mp_raise_RuntimeError(
                    MP_ERROR_TEXT("Mount point directory missing"));
            }
        } else {
            mp_raise_RuntimeError(
                MP_ERROR_TEXT("Mount point directory missing"));
        }
    }

    // Check mount point not already in use.
    const char *path_out;
    mp_vfs_mount_t *existing = mp_vfs_lookup_path(abs_mount_path, &path_out);
    if (existing != MP_VFS_NONE && existing != MP_VFS_ROOT) {
        if (vfs->len != 1 && existing->len == 1) {
            // Root is mounted — allow sub-mount.
        } else {
            mp_raise_OSError(MP_EPERM);
        }
    }

    // Call VFS object's mount method.
    mp_obj_t args[2] = { mp_const_false, mp_const_false };
    mp_obj_t meth[4];
    mp_load_method(vfs->obj, MP_QSTR_mount, meth);
    meth[2] = args[0];
    meth[3] = args[1];
    mp_call_method_n_kw(2, 0, meth);

    // Insert into mount table.
    mp_vfs_mount_t **vfsp = &MP_STATE_VM(vfs_mount_table);
    vfs->next = *vfsp;
    *vfsp = vfs;
}

void common_hal_storage_umount_object(mp_obj_t vfs_obj) {
    mp_vfs_mount_t *vfs = NULL;
    for (mp_vfs_mount_t **vfsp = &MP_STATE_VM(vfs_mount_table);
         *vfsp != NULL; vfsp = &(*vfsp)->next) {
        if ((*vfsp)->obj == vfs_obj) {
            vfs = *vfsp;
            *vfsp = (*vfsp)->next;
            break;
        }
    }
    if (vfs == NULL) {
        mp_raise_OSError(MP_EINVAL);
    }
    if (MP_STATE_VM(vfs_cur) == vfs) {
        MP_STATE_VM(vfs_cur) = MP_VFS_ROOT;
    }
    mp_obj_t meth[2];
    mp_load_method(vfs->obj, MP_QSTR_umount, meth);
    mp_call_method_n_kw(0, 0, meth);
}

void common_hal_storage_umount_path(const char *mount_path) {
    const char *abs = common_hal_os_path_abspath(mount_path);
    for (mp_vfs_mount_t **vfsp = &MP_STATE_VM(vfs_mount_table);
         *vfsp != NULL; vfsp = &(*vfsp)->next) {
        if (strcmp(abs, (*vfsp)->str) == 0) {
            common_hal_storage_umount_object((*vfsp)->obj);
            return;
        }
    }
    mp_raise_OSError(MP_EINVAL);
}

mp_obj_t common_hal_storage_getmount(const char *mount_path) {
    const char *abs = common_hal_os_path_abspath(mount_path);
    for (mp_vfs_mount_t *vfs = MP_STATE_VM(vfs_mount_table);
         vfs != NULL; vfs = vfs->next) {
        if (strcmp(abs, vfs->str) == 0) {
            return vfs->obj;
        }
    }
    mp_raise_OSError(MP_EINVAL);
}

// ──────────────────────────────────────────────────────────────────────
// remount — who may write CIRCUITPY: code or the USB host (the page, MCP)
// ──────────────────────────────────────────────────────────────────────

// Who has CIRCUITPY, kept outside the VM (boot.py runs in a VM of its own, and
// code.py's mounts the drive again): as on a board, the file system outlives it.
static bool _code_owns_drive = false;
// Shared (the host's choice, not like a board): code and the host may both write the
// drive at any time, and remount is accepted anywhere.  Off by default.
static bool _drive_shared = false;

// The port: at each boot the USB host has the drive again (before boot.py).
void wasm_drive_reset_owner(void) {
    _code_owns_drive = false;
}
bool wasm_drive_code_owns(void) {
    return _code_owns_drive;
}
bool wasm_drive_shared(void) {
    return _drive_shared;
}

// The root VfsPosix (CIRCUITPY), or MP_OBJ_NULL.
mp_obj_t wasm_circuitpy_vfs(void) {
    for (mp_vfs_mount_t *vfs = MP_STATE_VM(vfs_mount_table); vfs != NULL; vfs = vfs->next) {
        if (vfs->len == 1 && vfs->str[0] == '/' && mp_obj_is_type(vfs->obj, &mp_type_vfs_posix)) {
            return vfs->obj;
        }
    }
    return MP_OBJ_NULL;
}

void common_hal_storage_remount(const char *mount_path, bool readonly,
                                bool disable_concurrent_write_protection) {
    (void)disable_concurrent_write_protection;
    const char *abs = common_hal_os_path_abspath(mount_path);
    mp_obj_t root = wasm_circuitpy_vfs();
    if (strcmp(abs, "/") != 0 || root == MP_OBJ_NULL) {
        // Another mount (an SD card): not shared with USB, nothing to hand over.
        return;
    }
    if (_drive_shared) {
        // Not like a board: both may write anyway; remember the program's wish.
        _code_owns_drive = !readonly;
        return;
    }
    // As on a board with USB connected: only boot.py, before the host has the
    // drive, may change who writes it.
    if (port_mem.state.sub_phase != SUB_BOOT_PY) {
        mp_raise_RuntimeError(MP_ERROR_TEXT("Cannot remount path when visible via USB."));
    }
    _code_owns_drive = !readonly;
    mp_vfs_posix_set_readonly(root, readonly);
}

// The host: share the drive (1) or not (0, as on a board), from now on.
__attribute__((export_name("cp_drive_set_shared")))
void cp_drive_set_shared(int shared) {
    _drive_shared = shared != 0;
    mp_obj_t root = wasm_circuitpy_vfs();
    if (root != MP_OBJ_NULL) {
        mp_vfs_posix_set_readonly(root, !(_drive_shared || _code_owns_drive));
    }
}

// For the host: may code write CIRCUITPY now (so the host may not)?
__attribute__((export_name("cp_drive_code_writable")))
int cp_drive_code_writable(void) {
    return _code_owns_drive && !_drive_shared;
}

// ──────────────────────────────────────────────────────────────────────
// erase_filesystem — clear CIRCUITPY, soft reboot
// ──────────────────────────────────────────────────────────────────────

NORETURN void common_hal_storage_erase_filesystem(bool extended) {
    (void)extended;
    // On WASM, "erase filesystem" means clear wasi-memfs and reload.
    // Since we can't truly reboot, raise SystemExit.
    mp_raise_msg(&mp_type_SystemExit,
                 MP_ERROR_TEXT("Filesystem erased. Reload to continue."));
    // Unreachable — mp_raise is NORETURN.
    for (;;) {}
}

// ──────────────────────────────────────────────────────────────────────
// USB drive — not applicable on WASM
// ──────────────────────────────────────────────────────────────────────

bool common_hal_storage_disable_usb_drive(void) {
    return false;
}

bool common_hal_storage_enable_usb_drive(void) {
    return false;
}
