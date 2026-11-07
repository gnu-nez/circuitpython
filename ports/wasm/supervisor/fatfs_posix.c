// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// FatFs-style file access on top of the POSIX VFS.
//
// Shared modules written for real boards (displayio.OnDiskBitmap, and
// gifio/audiocore by the same pattern) take a FatFs file object
// (pyb_file_obj_t, "mp_type_fileio") and read it with f_read()/f_lseek().
// This port's files come from the POSIX VFS instead.  A POSIX file object
// has the same layout as pyb_file_obj_t up to the first field after the base
// ({base, int fd} versus {base, FIL fp}), so here a "FIL" is read as the fd
// stored at that position, and mpconfigport.h maps mp_type_fileio to the
// POSIX binary file type.  f_read and f_lseek work on both kinds; f_open and
// f_close (read-only) are for files this file opens itself, below.

#include <fcntl.h>
#include <string.h>
#include <unistd.h>

#include "py/mpconfig.h"

#if !MICROPY_VFS_FAT

#include "lib/oofatfs/ff.h"

static int fil_fd(FIL *fp) {
    return *(int *)fp;
}

// FILs this file opened itself (f_open, used by supervisor/shared/settings.c
// to read /settings.toml) are whole FIL structs, so their size and position
// are kept up to date for the FatFs macros (f_size, f_eof, f_tell).  Other
// FILs are POSIX file objects (see above), and only their fd is touched.
#define MAX_OWNED 4
static FIL *owned[MAX_OWNED];

static bool is_owned(FIL *fp) {
    for (int i = 0; i < MAX_OWNED; i++) {
        if (owned[i] == fp) {
            return true;
        }
    }
    return false;
}

FRESULT f_open(FATFS *fs, FIL *fp, const TCHAR *path, BYTE mode) {
    (void)fs;
    if (mode & (FA_WRITE | FA_CREATE_ALWAYS | FA_CREATE_NEW | FA_OPEN_ALWAYS)) {
        return FR_DENIED;                 // read-only: all settings.c needs
    }
    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        return FR_NO_FILE;
    }
    int slot = -1;
    for (int i = 0; i < MAX_OWNED; i++) {
        if (owned[i] == NULL) {
            slot = i;
            break;
        }
    }
    if (slot < 0) {
        close(fd);
        return FR_TOO_MANY_OPEN_FILES;
    }
    memset(fp, 0, sizeof(*fp));
    *(int *)fp = fd;                      // where fil_fd() looks
    off_t size = lseek(fd, 0, SEEK_END);
    lseek(fd, 0, SEEK_SET);
    fp->obj.objsize = size < 0 ? 0 : (FSIZE_t)size;
    owned[slot] = fp;
    return FR_OK;
}

FRESULT f_close(FIL *fp) {
    for (int i = 0; i < MAX_OWNED; i++) {
        if (owned[i] == fp) {
            close(fil_fd(fp));
            owned[i] = NULL;
        }
    }
    return FR_OK;                         // a POSIX file object closes itself
}

FRESULT f_read(FIL *fp, void *buff, UINT btr, UINT *br) {
    ssize_t n = read(fil_fd(fp), buff, btr);
    if (n < 0) {
        *br = 0;
        if (is_owned(fp)) {
            fp->err = 1;
        }
        return FR_DISK_ERR;
    }
    *br = (UINT)n;
    if (is_owned(fp)) {
        fp->fptr += (FSIZE_t)n;
    }
    return FR_OK;
}

FRESULT f_lseek(FIL *fp, FSIZE_t ofs) {
    if (lseek(fil_fd(fp), (off_t)ofs, SEEK_SET) < 0) {
        return FR_DISK_ERR;
    }
    if (is_owned(fp)) {
        fp->fptr = ofs;
    }
    return FR_OK;
}

// settings.c asks for the CIRCUITPY mount before opening /settings.toml.
// There's no FatFs mount here; any non-NULL mount will do, since f_open
// ignores it and opens the path on the POSIX VFS (the drive's root).
#include "extmod/vfs_fat.h"
static fs_user_mount_t circuitpy_placeholder;
fs_user_mount_t *filesystem_circuitpy(void) {
    return &circuitpy_placeholder;
}

#endif
