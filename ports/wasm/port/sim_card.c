// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/sim_card.c — the simulated SD card is what a card is: a block
// device with a FAT filesystem on it, which a program mounts with CircuitPython's own VfsFat
// (storage.mount(storage.VfsFat(sdcardio.SDCard(spi, cs)), "/sd")).  The card is in the slot when
// the host's drive folder has a /.sdcard folder; the first time a program opens it, a RAM image is
// formatted (as VfsFat.mkfs does: FAT, no partition table) and that folder's files are copied on.
// What programs write there goes back to the folder when a program ends (wasm_card_export), so the
// host sees it, as it would after taking the card out.  The frozen sdcardio stand-in
// (modules/sdcard_sim/sdcardio.py) reaches it through the _simcard module.


#include <dirent.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "py/mperrno.h"
#include "py/runtime.h"
#include "extmod/vfs.h"
#include "extmod/vfs_fat.h"
#include "lib/oofatfs/ff.h"

#define CARD_FOLDER "/.sdcard"
#define CARD_IMAGE "/.sdcard.img"                  // or a card's raw image (any format: exFAT too), used as it is
#define CARD_IMAGE_MAX (64u * 1024 * 1024)
#define CARD_BLOCK 512
#ifndef WASM_CARD_BLOCKS
#define WASM_CARD_BLOCKS 8192                     // a 4 MB card (a small one, kept in memory)
#endif

static uint8_t *card;                             // the image (malloc's), once a program opened it
static uint32_t card_blocks = WASM_CARD_BLOCKS;   // its blocks (an image file's own count)
static bool card_is_image;                        // from CARD_IMAGE (saved back whole), not the folder
static bool card_written;                         // since the last export
static fs_user_mount_t card_vfs;                  // the port's own view, to format, fill and export
static uint8_t chunk[4096];

// ── The block device (native, as supervisor/shared/flash.c's) ──

static mp_uint_t card_read(mp_obj_t self, uint8_t *dest, uint32_t block, uint32_t n) {
    (void)self;
    if (!card || block + n > card_blocks) {
        return 1;
    }
    memcpy(dest, card + (size_t)block * CARD_BLOCK, (size_t)n * CARD_BLOCK);
    return 0;
}

static mp_uint_t card_write(mp_obj_t self, const uint8_t *src, uint32_t block, uint32_t n) {
    (void)self;
    if (!card || block + n > card_blocks) {
        return 1;
    }
    memcpy(card + (size_t)block * CARD_BLOCK, src, (size_t)n * CARD_BLOCK);
    card_written = true;
    return 0;
}

static bool card_ioctl(mp_obj_t self, size_t cmd, size_t arg, mp_int_t *out) {
    (void)self;
    (void)arg;
    switch (cmd) {
        case MP_BLOCKDEV_IOCTL_INIT:
        case MP_BLOCKDEV_IOCTL_DEINIT:
        case MP_BLOCKDEV_IOCTL_SYNC:
            *out = 0;
            return true;
        case MP_BLOCKDEV_IOCTL_BLOCK_COUNT:
            *out = card_blocks;
            return true;
        case MP_BLOCKDEV_IOCTL_BLOCK_SIZE:
            *out = CARD_BLOCK;
            return true;
        default:
            return false;
    }
}

static void card_vfs_init(void) {
    memset(&card_vfs, 0, sizeof(card_vfs));
    card_vfs.base.type = &mp_fat_vfs_type;
    card_vfs.blockdev.flags = MP_BLOCKDEV_FLAG_NATIVE | MP_BLOCKDEV_FLAG_HAVE_IOCTL;
    card_vfs.blockdev.block_size = CARD_BLOCK;
    card_vfs.fatfs.drv = &card_vfs;               // part 0: no partition table, as VfsFat.mkfs makes it
    card_vfs.blockdev.readblocks[0] = mp_const_none;
    card_vfs.blockdev.readblocks[1] = (mp_obj_t)&card_vfs.blockdev;
    card_vfs.blockdev.readblocks[2] = (mp_obj_t)card_read;
    card_vfs.blockdev.writeblocks[0] = mp_const_none;
    card_vfs.blockdev.writeblocks[1] = (mp_obj_t)&card_vfs.blockdev;
    card_vfs.blockdev.writeblocks[2] = (mp_obj_t)card_write;
    card_vfs.blockdev.u.ioctl[0] = mp_const_none;
    card_vfs.blockdev.u.ioctl[1] = (mp_obj_t)&card_vfs.blockdev;
    card_vfs.blockdev.u.ioctl[2] = (mp_obj_t)card_ioctl;
}

// ── The host's folder onto the card, and back ──

static void fill_from(const char *rel) {
    char host[512];
    snprintf(host, sizeof(host), "%s%s%s", CARD_FOLDER, rel[0] ? "/" : "", rel);
    DIR *d = opendir(host);
    if (!d) {
        return;
    }
    struct dirent *e;
    while ((e = readdir(d)) != NULL) {
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) {
            continue;
        }
        char sub[512], hpath[640], fpath[520];
        snprintf(sub, sizeof(sub), "%s%s%s", rel, rel[0] ? "/" : "", e->d_name);
        snprintf(hpath, sizeof(hpath), "%s/%s", CARD_FOLDER, sub);
        snprintf(fpath, sizeof(fpath), "/%s", sub);
        struct stat st;
        if (stat(hpath, &st) != 0) {
            continue;
        }
        if (S_ISDIR(st.st_mode)) {
            f_mkdir(&card_vfs.fatfs, fpath);
            fill_from(sub);
        } else if (S_ISREG(st.st_mode)) {
            FILE *in = fopen(hpath, "rb");
            FIL out;
            if (in && f_open(&card_vfs.fatfs, &out, fpath, FA_WRITE | FA_CREATE_ALWAYS) == FR_OK) {
                size_t got;
                UINT wrote;
                while ((got = fread(chunk, 1, sizeof(chunk), in)) > 0 && f_write(&out, chunk, got, &wrote) == FR_OK && wrote == got) {
                }
                f_close(&out);
            }
            if (in) {
                fclose(in);
            }
        }
    }
    closedir(d);
}

static void export_to(const char *fat_dir) {
    FF_DIR dir;
    FILINFO fno;
    if (f_opendir(&card_vfs.fatfs, &dir, fat_dir) != FR_OK) {
        return;
    }
    while (f_readdir(&dir, &fno) == FR_OK && fno.fname[0]) {
        char fpath[520], hpath[640];
        snprintf(fpath, sizeof(fpath), "%s/%s", strcmp(fat_dir, "/") ? fat_dir : "", fno.fname);
        snprintf(hpath, sizeof(hpath), "%s%s", CARD_FOLDER, fpath);
        if (fno.fattrib & AM_DIR) {
            mkdir(hpath, 0777);
            export_to(fpath);
        } else {
            FIL in;
            FILE *out = fopen(hpath, "wb");
            if (out && f_open(&card_vfs.fatfs, &in, fpath, FA_READ) == FR_OK) {
                UINT got;
                while (f_read(&in, chunk, sizeof(chunk), &got) == FR_OK && got > 0) {
                    fwrite(chunk, 1, got, out);
                }
                f_close(&in);
            }
            if (out) {
                fclose(out);
            }
        }
    }
    f_closedir(&dir);
}

/** The card's files back to the host's folder, if a program wrote it (at a program's end, once
 *  CircuitPython's unmounting has flushed it). */
void wasm_card_export(void) {
    if (!card || !card_written) {
        return;
    }
    card_written = false;
    if (card_is_image) {                          // (an image card: saved back whole, as written)
        FILE *f = fopen(CARD_IMAGE, "wb");
        if (f) {
            fwrite(card, CARD_BLOCK, card_blocks, f);
            fclose(f);
        }
        return;
    }
    if (f_mount(&card_vfs.fatfs) == FR_OK) {
        export_to("/");
        f_umount(&card_vfs.fatfs);
    }
}

// ── _simcard: for the sdcardio stand-in ──

static mp_obj_t simcard_present(void) {
    struct stat st;
    return mp_obj_new_bool((stat(CARD_FOLDER, &st) == 0 && S_ISDIR(st.st_mode)) || (stat(CARD_IMAGE, &st) == 0 && S_ISREG(st.st_mode)));
}
static MP_DEFINE_CONST_FUN_OBJ_0(simcard_present_obj, simcard_present);

static mp_obj_t simcard_open(void) {
    if (card) {
        return mp_const_none;                     // the card stays in the slot
    }
    struct stat st;
    if (stat(CARD_IMAGE, &st) == 0 && S_ISREG(st.st_mode)) {
        // A card's raw image: used as it is (exFAT, FAT32, partitioned or not), its size its own.
        if (st.st_size <= 0 || st.st_size % CARD_BLOCK || (uint64_t)st.st_size > CARD_IMAGE_MAX) {
            mp_raise_OSError(MP_EINVAL);
        }
        FILE *f = fopen(CARD_IMAGE, "rb");
        card = f ? malloc((size_t)st.st_size) : NULL;
        if (!card || fread(card, 1, (size_t)st.st_size, f) != (size_t)st.st_size) {
            if (f) {
                fclose(f);
            }
            free(card);
            card = NULL;
            mp_raise_OSError(f ? MP_EIO : MP_ENOENT);
        }
        fclose(f);
        card_blocks = (uint32_t)(st.st_size / CARD_BLOCK);
        card_is_image = true;
        card_written = false;
        return mp_const_none;
    }
    card_blocks = WASM_CARD_BLOCKS;
    card_is_image = false;
    card = calloc(WASM_CARD_BLOCKS, CARD_BLOCK);
    if (!card) {
        mp_raise_OSError(MP_ENOMEM);
    }
    card_vfs_init();
    static uint8_t work[FF_MAX_SS];
    if (f_mkfs(&card_vfs.fatfs, FM_FAT | FM_SFD, 0, work, sizeof(work)) != FR_OK || f_mount(&card_vfs.fatfs) != FR_OK) {
        free(card);
        card = NULL;
        mp_raise_OSError(MP_EIO);
    }
    f_setlabel(&card_vfs.fatfs, "SDCARD");
    fill_from("");
    f_umount(&card_vfs.fatfs);
    card_written = false;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_0(simcard_open_obj, simcard_open);

static mp_obj_t simcard_count(void) {
    return MP_OBJ_NEW_SMALL_INT(card_blocks);
}
static MP_DEFINE_CONST_FUN_OBJ_0(simcard_count_obj, simcard_count);

static mp_obj_t simcard_readblocks(mp_obj_t block_in, mp_obj_t buf_in) {
    mp_buffer_info_t b;
    mp_get_buffer_raise(buf_in, &b, MP_BUFFER_WRITE);
    if (card_read(MP_OBJ_NULL, b.buf, mp_obj_get_int(block_in), b.len / CARD_BLOCK)) {
        mp_raise_OSError(MP_EIO);
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_2(simcard_readblocks_obj, simcard_readblocks);

static mp_obj_t simcard_writeblocks(mp_obj_t block_in, mp_obj_t buf_in) {
    mp_buffer_info_t b;
    mp_get_buffer_raise(buf_in, &b, MP_BUFFER_READ);
    if (card_write(MP_OBJ_NULL, b.buf, mp_obj_get_int(block_in), b.len / CARD_BLOCK)) {
        mp_raise_OSError(MP_EIO);
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_2(simcard_writeblocks_obj, simcard_writeblocks);

static const mp_rom_map_elem_t simcard_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR__simcard) },
    { MP_ROM_QSTR(MP_QSTR_present), MP_ROM_PTR(&simcard_present_obj) },
    { MP_ROM_QSTR(MP_QSTR_open), MP_ROM_PTR(&simcard_open_obj) },
    { MP_ROM_QSTR(MP_QSTR_count), MP_ROM_PTR(&simcard_count_obj) },
    { MP_ROM_QSTR(MP_QSTR_readblocks), MP_ROM_PTR(&simcard_readblocks_obj) },
    { MP_ROM_QSTR(MP_QSTR_writeblocks), MP_ROM_PTR(&simcard_writeblocks_obj) },
};
static MP_DEFINE_CONST_DICT(simcard_globals, simcard_globals_table);

const mp_obj_module_t simcard_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&simcard_globals,
};
MP_REGISTER_MODULE(MP_QSTR__simcard, simcard_module);

