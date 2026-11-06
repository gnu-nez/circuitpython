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
// POSIX binary file type.  Only f_read and f_lseek are provided; FatFs
// macros that look inside FIL (f_size, f_tell) are not supported.

#include <unistd.h>

#include "py/mpconfig.h"

#if !MICROPY_VFS_FAT

#include "lib/oofatfs/ff.h"

static int fil_fd(FIL *fp) {
    return *(int *)fp;
}

FRESULT f_read(FIL *fp, void *buff, UINT btr, UINT *br) {
    ssize_t n = read(fil_fd(fp), buff, btr);
    if (n < 0) {
        *br = 0;
        return FR_DISK_ERR;
    }
    *br = (UINT)n;
    return FR_OK;
}

FRESULT f_lseek(FIL *fp, FSIZE_t ofs) {
    return lseek(fil_fd(fp), (off_t)ofs, SEEK_SET) < 0 ? FR_DISK_ERR : FR_OK;
}

#endif
