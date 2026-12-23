// SPDX-FileCopyrightText: 2026 the circuitpython-wasm-port authors
// SPDX-License-Identifier: MIT
//
// port/file_reader.c — how the port reads a Python file: the port's own file reader, as MicroPython
// lets a port have one (mpconfigport.h: MICROPY_READER_VFS 0, MICROPY_HAS_FILE_READER 1), so
// every module MicroPython compiles from a file, code.py and each one it imports, passes through
// the logic analyzer's directive filter (js/analyzer/directives.mjs) on its way in.  The file is
// read through the VFS (CIRCUITPY, FAT), all at once, as extmod/vfs_reader.c reads it in pieces.

#include "py/lexer.h"
#include "py/reader.h"
#include "py/runtime.h"
#include "py/stream.h"
#include "extmod/vfs.h"
#include "port/hw_imports.h"

#include <string.h>

// The whole file, as open() would read it (OSError if it can't).
static void read_all(qstr filename, vstr_t *v) {
    mp_obj_t args[2] = { MP_OBJ_NEW_QSTR(filename), MP_OBJ_NEW_QSTR(MP_QSTR_rb) };
    mp_obj_t file = mp_vfs_open(MP_ARRAY_SIZE(args), &args[0], (mp_map_t *)&mp_const_empty_map);
    vstr_init(v, 512);
    for (;;) {
        char *p = vstr_add_len(v, 512);
        int err;
        mp_uint_t n = mp_stream_rw(file, p, 512, &err, MP_STREAM_RW_READ);
        if (n == MP_STREAM_ERROR) {
            mp_stream_close(file);
            mp_raise_OSError(err);
        }
        v->len -= 512 - n;
        if (n == 0) {
            break;
        }
    }
    mp_stream_close(file);
}

// A file's bytes (an .mpy, or source), for MicroPython's reader users.
void mp_reader_new_file(mp_reader_t *reader, qstr filename) {
    vstr_t v;
    read_all(filename, &v);
    mp_reader_new_mem(reader, (const byte *)v.buf, v.len, v.alloc);
}

// A program's lexer: its source as the directive filter leaves it (*filtered: whether it changed).
// Line numbers stay as in the file.
mp_lexer_t *wasm_lexer_for_file(qstr name, bool *filtered) {
    const char *path = qstr_str(name);
    vstr_t src;
    read_all(name, &src);
    int32_t n = hw_source_filter(path, strlen(path), src.buf, src.len);
    *filtered = n >= 0;
    if (n < 0) {
        return mp_lexer_new_from_str_len(name, src.buf, src.len, src.alloc);
    }
    vstr_clear(&src);
    char *out = m_new(char, n + 1);
    hw_source_filter_copy(out);
    return mp_lexer_new_from_str_len(name, out, n, n + 1);
}

// Every module compiled from a file (import, and code.py through supervisor/compile.c).
mp_lexer_t *mp_lexer_new_from_file(qstr filename) {
    bool filtered;
    return wasm_lexer_for_file(filename, &filtered);
}
