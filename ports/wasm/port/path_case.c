// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/path_case.c — CIRCUITPY is FAT, which ignores case, so a guide that
// opens /Fonts/x.bdf for fonts/x.bdf works on a board.  The simulator's drive
// is a host folder (or the page's in-memory one), which may not ignore case.
// So a path that doesn't exist as written is matched against what's there,
// component by component, ignoring case; components that match nothing are
// kept as written (for a new file).  The path as written wins when it exists.

#include <dirent.h>
#include <stdbool.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>

#define PATH_MAX_CASE 512

static char fixed[PATH_MAX_CASE];

const char *wasm_path_case(const char *path) {
    struct stat st;
    if (path == NULL || stat(path, &st) == 0) {
        return path;
    }
    size_t n = strlen(path);
    if (n + 1 > sizeof(fixed)) {
        return path;
    }
    size_t out = 0;
    const char *p = path;
    if (*p == '/') {
        fixed[out++] = '/';
        p++;
    }
    fixed[out] = 0;
    bool matching = true;               // while the folders so far exist
    while (*p) {
        const char *slash = strchr(p, '/');
        size_t len = slash ? (size_t)(slash - p) : strlen(p);
        const char *use = p;
        size_t use_len = len;
        char name[256];
        if (matching && len && len < sizeof(name)) {
            memcpy(name, p, len);
            name[len] = 0;
            DIR *d = opendir(out ? fixed : ".");
            struct dirent *e;
            bool found = false;
            if (d) {
                while ((e = readdir(d)) != NULL) {
                    if (strcmp(e->d_name, name) == 0) {
                        found = true;           // as written
                        break;
                    }
                    if (!found && strcasecmp(e->d_name, name) == 0) {
                        strcpy(name, e->d_name);
                        found = true;
                    }
                }
                closedir(d);
            }
            if (found) {
                use = name;
                use_len = strlen(name);
            } else {
                matching = false;
            }
        }
        if (out + use_len + 2 > sizeof(fixed)) {
            return path;
        }
        memcpy(fixed + out, use, use_len);
        out += use_len;
        if (slash) {
            fixed[out++] = '/';
        }
        fixed[out] = 0;
        p += len + (slash ? 1 : 0);
    }
    return fixed;
}
