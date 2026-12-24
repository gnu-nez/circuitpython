// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/fat_seed.c — at power-on, the host's drive folder (the WASI root) is
// copied into the FAT CIRCUITPY, as files copied over USB would be; what didn't fit is reported.


#include <dirent.h>
#include <stdlib.h>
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
#include "port/circuitpy_fat.h"

static size_t n_files, n_bytes, n_skipped;
static bool full;
static uint32_t seed_ms;
// The host turns the copy from its folder off when it gives the drive as an image (the image is the
// drive: cp_fat_set_seed(0) before the first frame).
static bool seed_enabled = true;
static uint8_t chunk[4096];

static void seed_dir(FATFS *fs, const char *rel) {
    char host[512];
    snprintf(host, sizeof(host), "/%s", rel);
    DIR *d = opendir(host);
    if (!d) {
        return;
    }
    struct dirent *e;
    while ((e = readdir(d)) != NULL) {
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..") || !strcmp(e->d_name, ".git")
            || (!rel[0] && (!strcmp(e->d_name, ".sdcard") || !strcmp(e->d_name, ".sdcard.img")))) {   // the SD card's (its folder, or its image), not CIRCUITPY's (port/sim_card.c)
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
                full = full || r == FR_DENIED;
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
            size_t got, done = 0;
            bool fits = true;
            while ((got = fread(chunk, 1, sizeof(chunk), in)) > 0) {
                UINT wrote = 0;
                if (f_write(&out, chunk, got, &wrote) != FR_OK || wrote < got) {
                    fits = false;
                    break;
                }
                done += wrote;
            }
            f_close(&out);
            fclose(in);
            if (fits) {
                n_bytes += done;
                n_files++;
            } else {
                f_unlink(fs, fpath);         // a part of a file is no file (and a smaller one after it may fit)
                full = true;
                n_skipped++;
            }
        }
    }
    closedir(d);
}

/** Copy the host's drive folder into CIRCUITPY (FAT); a line says what was copied and how fast. */
void wasm_fat_seed(void) {
    fs_user_mount_t *vfs = circuitpy_fat();
    if (!vfs || !seed_enabled) {
        return;
    }
    uint64_t t0 = mp_hal_ticks_ms();
    n_files = n_bytes = n_skipped = 0;
    full = false;
    seed_dir(&vfs->fatfs, "");
    supervisor_flash_flush();
    seed_ms = (uint32_t)(mp_hal_ticks_ms() - t0);
    if (full || n_skipped) {                // only when something didn't make it (the console is the program's)
        mp_printf(&mp_plat_print, "[fat] CIRCUITPY: %u files (%u bytes) copied%s\n", (unsigned)n_files, (unsigned)n_bytes,
            full ? "; the drive is full: some didn't fit" : "; some couldn't be copied");
    }
}


// ── The host's access to the FAT CIRCUITPY (MCP, the page, tests), between frames ──
// Paths are absolute ("/code.py").  Results go in a buffer the host reads (cp_fat_buf/len).

static uint8_t *fat_buf;
static size_t fat_len;

// (The host's buffer is malloc's, not the VM's heap: nothing in Python refers to it, so a
// collection would free it.  And nothing here may allocate on the VM's heap even for a moment:
// these calls come between frames, outside the VM, where a MemoryError has no one to catch it
// (nlr_jump_fail, abort()), and a program can be holding all the memory there is just then.)
static bool fat_buf_room(size_t n) {
    static size_t fat_cap;
    if (n > fat_cap || fat_buf == NULL) {
        size_t cap = n < 256 ? 256 : n + n / 2;
        uint8_t *p = realloc(fat_buf, cap);
        if (p == NULL) {
            return false;
        }
        fat_buf = p;
        fat_cap = cap;
    }
    return true;
}

// Memory the host fills (a path, a file's bytes) before a call; malloc's, freed by the host.
__attribute__((export_name("cp_host_alloc"))) uintptr_t cp_host_alloc(uint32_t n) { return (uintptr_t)malloc(n ? n : 1); }
__attribute__((export_name("cp_host_free"))) void cp_host_free(uintptr_t p) { free((void *)p); }
__attribute__((export_name("cp_fat_buf"))) uintptr_t cp_fat_buf(void) { return (uintptr_t)fat_buf; }
__attribute__((export_name("cp_fat_len"))) uint32_t cp_fat_len(void) { return (uint32_t)fat_len; }
__attribute__((export_name("cp_fat_seed_ms"))) uint32_t cp_fat_seed_ms(void) { return seed_ms; }

// The copy from the host's folder at each boot: on (the default) or off (the host gave an image).
__attribute__((export_name("cp_fat_set_seed"))) void cp_fat_set_seed(int on) { seed_enabled = on != 0; }

// Everything written so far onto the image (CircuitPython's own filesystem_flush), before the host
// saves it.
__attribute__((export_name("cp_fat_flush"))) void cp_fat_flush(void) { filesystem_flush(); }

// The drive is mounted when the VM starts, which is at the first frame: a host that asks for a
// file as soon as the board exists (the page's editor, for the stored drive's code.py) got "no
// such file" for one that's there.  So the host's drive calls start the VM first if it hasn't
// started (port/port_step.c), as the first frame would.
void wasm_vm_ensure_started(void);

static FATFS *fat_fs(void) {
    wasm_vm_ensure_started();
    fs_user_mount_t *vfs = circuitpy_fat();
    return vfs ? &vfs->fatfs : NULL;
}

// A directory's entries as text, one per line: "d name" or "f size name".  -1: no such directory
// (or no memory for the listing).
__attribute__((export_name("cp_fat_list")))
int32_t cp_fat_list(const char *path) {
    FATFS *fs = fat_fs();
    FF_DIR dir;
    FILINFO fno;
    if (!fs || f_opendir(fs, &dir, path) != FR_OK) {
        return -1;
    }
    size_t len = 0;
    bool ok = fat_buf_room(1);
    while (ok && f_readdir(&dir, &fno) == FR_OK && fno.fname[0]) {
        size_t name = strlen(fno.fname);
        ok = fat_buf_room(len + name + 16);             // "f 4294967295 ", the name, a newline
        if (!ok) {
            break;
        }
        char *p = (char *)fat_buf + len;
        if (fno.fattrib & AM_DIR) {
            *p++ = 'd';
        } else {
            char digits[10];
            size_t n = 0;
            uint32_t size = (uint32_t)fno.fsize;
            do {
                digits[n++] = (char)('0' + size % 10);
                size /= 10;
            } while (size);
            *p++ = 'f';
            *p++ = ' ';
            while (n) {
                *p++ = digits[--n];
            }
        }
        *p++ = ' ';
        memcpy(p, fno.fname, name);
        p += name;
        *p++ = '\n';
        len = (size_t)(p - (char *)fat_buf);
    }
    f_closedir(&dir);
    if (!ok) {
        return -1;
    }
    fat_len = len;
    return (int32_t)fat_len;
}

// A file's bytes into the buffer; -1: no such file.
__attribute__((export_name("cp_fat_read")))
int32_t cp_fat_read(const char *path) {
    FATFS *fs = fat_fs();
    FIL fp;
    if (!fs || f_open(fs, &fp, path, FA_READ) != FR_OK) {
        return -1;
    }
    size_t n = f_size(&fp);
    if (!fat_buf_room(n ? n : 1)) {
        f_close(&fp);
        return -1;
    }
    UINT got = 0;
    f_read(&fp, fat_buf, n, &got);
    f_close(&fp);
    fat_len = got;
    return (int32_t)got;
}

// Write a whole file (made, or replaced), its directories made too: 0, or a FatFs error (7: the
// drive is full or the like).  As the USB host writes it: whatever code may think of it.
// The host writes as CircuitPython's other non-USB-MSC writers (BLE file transfer, the web workflow)
// do: holding filesystem_lock, which lets FatFs past the write protection the USB host's ownership
// sets (supervisor/shared/filesystem.c).
static int32_t locked_write(const char *path, const uint8_t *data, uint32_t len);
__attribute__((export_name("cp_fat_write")))
int32_t cp_fat_write(const char *path, const uint8_t *data, uint32_t len) {
    wasm_vm_ensure_started();
    supervisor_vfs_t *vfs = filesystem_circuitpy();
    if (!vfs || !filesystem_lock(vfs)) {
        return -1;
    }
    int32_t r = locked_write(path, data, len);
    filesystem_unlock(vfs);
    supervisor_flash_flush();
    return r;
}
static int32_t locked_write(const char *path, const uint8_t *data, uint32_t len) {
    FATFS *fs = fat_fs();
    if (!fs) {
        return -1;
    }
    char dirs[256];
    for (const char *p = path + 1; (p = strchr(p, '/')) != NULL; p++) {
        size_t n = (size_t)(p - path);
        if (n >= sizeof(dirs)) {
            break;
        }
        memcpy(dirs, path, n);
        dirs[n] = 0;
        f_mkdir(fs, dirs);
    }
    FIL fp;
    FRESULT r = f_open(fs, &fp, path, FA_WRITE | FA_CREATE_ALWAYS);
    if (r != FR_OK) {
        return (int32_t)r;
    }
    UINT wrote = 0;
    r = f_write(&fp, data, len, &wrote);
    f_close(&fp);
    return r != FR_OK ? (int32_t)r : wrote < len ? (int32_t)FR_DENIED : 0;
}

// Make a directory (an empty one, as a computer's copy would): 0 (made, or there already), or a FatFs error.
__attribute__((export_name("cp_fat_mkdir")))
int32_t cp_fat_mkdir(const char *path) {
    wasm_vm_ensure_started();
    supervisor_vfs_t *vfs = filesystem_circuitpy();
    if (!vfs || !filesystem_lock(vfs)) {
        return -1;
    }
    FRESULT r = f_mkdir(&vfs->fat.fatfs, path);
    filesystem_unlock(vfs);
    supervisor_flash_flush();
    return r == FR_EXIST ? 0 : (int32_t)r;
}

// Remove a file or an empty directory: 0, or a FatFs error.
__attribute__((export_name("cp_fat_remove")))
int32_t cp_fat_remove(const char *path) {
    wasm_vm_ensure_started();
    supervisor_vfs_t *vfs = filesystem_circuitpy();
    if (!vfs || !filesystem_lock(vfs)) {
        return -1;
    }
    FRESULT r = f_unlink(&vfs->fat.fatfs, path);
    filesystem_unlock(vfs);
    supervisor_flash_flush();
    return (int32_t)r;
}
