// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/fat_seed.c — with WASM_FAT_DRIVE=1: at boot, the host's drive folder (the WASI root) is
// copied into the FAT CIRCUITPY, as files copied over USB would be; what didn't fit is reported.

#if WASM_FAT_DRIVE

#include <dirent.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>

#include "py/mphal.h"
#include "py/runtime.h"
#include "extmod/vfs_fat.h"
#include "lib/oofatfs/ff.h"
#include "supervisor/filesystem.h"
#include "supervisor/flash.h"

static size_t n_files, n_bytes, n_skipped;
static bool full;
static uint8_t chunk[4096];

static void seed_dir(FATFS *fs, const char *rel) {
    char host[512];
    snprintf(host, sizeof(host), "/%s", rel);
    DIR *d = opendir(host);
    if (!d) {
        return;
    }
    struct dirent *e;
    while ((e = readdir(d)) != NULL && !full) {
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..") || !strcmp(e->d_name, ".git")) {
            continue;
        }
        char sub[512], hpath[512], fpath[512];
        snprintf(sub, sizeof(sub), "%s%s%s", rel, rel[0] ? "/" : "", e->d_name);
        snprintf(hpath, sizeof(hpath), "/%s", sub);
        snprintf(fpath, sizeof(fpath), "/%s", sub);
        struct stat st;
        if (stat(hpath, &st) != 0) {
            continue;
        }
        if (S_ISDIR(st.st_mode)) {
            FRESULT r = f_mkdir(fs, fpath);
            if (r != FR_OK && r != FR_EXIST) {
                n_skipped++;
                if (r == FR_DENIED) {
                    full = true;
                }
                continue;
            }
            seed_dir(fs, sub);
        } else if (S_ISREG(st.st_mode)) {
            FILE *in = fopen(hpath, "rb");
            FIL out;
            if (!in || f_open(fs, &out, fpath, FA_WRITE | FA_CREATE_ALWAYS) != FR_OK) {
                if (in) {
                    fclose(in);
                }
                n_skipped++;
                continue;
            }
            size_t got;
            while ((got = fread(chunk, 1, sizeof(chunk), in)) > 0) {
                UINT wrote = 0;
                if (f_write(&out, chunk, got, &wrote) != FR_OK || wrote < got) {
                    full = true;
                    break;
                }
                n_bytes += wrote;
            }
            f_close(&out);
            fclose(in);
            if (full) {
                f_unlink(fs, fpath);         // a part of a file is no file
                n_skipped++;
            } else {
                n_files++;
            }
        }
    }
    closedir(d);
}

/** Copy the host's drive folder into CIRCUITPY (FAT); a line says what was copied and how fast. */
void wasm_fat_seed(void) {
    fs_user_mount_t *vfs = filesystem_circuitpy();
    if (!vfs) {
        return;
    }
    uint64_t t0 = mp_hal_ticks_ms();
    n_files = n_bytes = n_skipped = 0;
    full = false;
    seed_dir(&vfs->fatfs, "");
    supervisor_flash_flush();
    mp_printf(&mp_plat_print, "[fat] CIRCUITPY: %u files (%u bytes) copied in %u ms%s\n",
        (unsigned)n_files, (unsigned)n_bytes, (unsigned)(mp_hal_ticks_ms() - t0),
        full ? " (the drive is full: the rest wasn't copied)" : n_skipped ? " (some couldn't be)" : "");
}

#endif // WASM_FAT_DRIVE
