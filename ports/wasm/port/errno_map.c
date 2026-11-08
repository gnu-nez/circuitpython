// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/errno_map.c — libc's errno (WASI's numbers: ENOENT 44) to CircuitPython's
// (MicroPython's internal ones, MICROPY_USE_INTERNAL_ERRNO: ENOENT 2), for
// errors that come from the host filesystem (extmod/vfs_posix*.c).

#include <errno.h>

#include "py/mperrno.h"

int wasm_errno_from_libc(int e) {
    switch (e) {
        case EPERM: return MP_EPERM;
        case ENOENT: return MP_ENOENT;
        case EIO: return MP_EIO;
        case EBADF: return MP_EBADF;
        case EAGAIN: return MP_EAGAIN;
        case ENOMEM: return MP_ENOMEM;
        case EACCES: return MP_EACCES;
        case EEXIST: return MP_EEXIST;
        case ENODEV: return MP_ENODEV;
        case EISDIR: return MP_EISDIR;
        case EINVAL: return MP_EINVAL;
        case ENOSPC: return MP_ENOSPC;
        case EROFS: return MP_EROFS;
        case ENOTDIR: return MP_ENOTDIR;
        case ENOTEMPTY: return 39;          // MicroPython's list has none; Linux's number, as newlib's
        case ENAMETOOLONG: return 36;       // likewise
        case EOPNOTSUPP: return MP_EOPNOTSUPP;
        case EINTR: return MP_EINTR;
        case ETIMEDOUT: return MP_ETIMEDOUT;
        default: return MP_EIO;
    }
}
