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

static bool card_present(void);

static mp_obj_t simcard_present(void) {
    return mp_obj_new_bool(card_present());
}
static MP_DEFINE_CONST_FUN_OBJ_0(simcard_present_obj, simcard_present);

// The card's image, made the first time (0) or an errno: no card (MP_ENOENT), a bad image, no memory.
static int card_open(void) {
    if (card) {
        return 0;                                 // the card stays in the slot
    }
    struct stat st;
    if (stat(CARD_IMAGE, &st) == 0 && S_ISREG(st.st_mode)) {
        // A card's raw image: used as it is (exFAT, FAT32, partitioned or not), its size its own.
        if (st.st_size <= 0 || st.st_size % CARD_BLOCK || (uint64_t)st.st_size > CARD_IMAGE_MAX) {
            return MP_EINVAL;
        }
        FILE *f = fopen(CARD_IMAGE, "rb");
        card = f ? malloc((size_t)st.st_size) : NULL;
        if (!card || fread(card, 1, (size_t)st.st_size, f) != (size_t)st.st_size) {
            if (f) {
                fclose(f);
            }
            free(card);
            card = NULL;
            return f ? MP_EIO : MP_ENOENT;
        }
        fclose(f);
        card_blocks = (uint32_t)(st.st_size / CARD_BLOCK);
        card_is_image = true;
        card_written = false;
        return 0;
    }
    card_blocks = WASM_CARD_BLOCKS;
    card_is_image = false;
    card = calloc(WASM_CARD_BLOCKS, CARD_BLOCK);
    if (!card) {
        return MP_ENOMEM;
    }
    card_vfs_init();
    static uint8_t work[FF_MAX_SS];
    if (f_mkfs(&card_vfs.fatfs, FM_FAT | FM_SFD, 0, work, sizeof(work)) != FR_OK || f_mount(&card_vfs.fatfs) != FR_OK) {
        free(card);
        card = NULL;
        return MP_EIO;
    }
    f_setlabel(&card_vfs.fatfs, "SDCARD");
    fill_from("");
    f_umount(&card_vfs.fatfs);
    card_written = false;
    return 0;
}

#ifdef DEFAULT_SD_CARD_DETECT
#include "common-hal/microcontroller/Pin.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
// The card-detect switch, read as shared-module/sdcardio's sdcardio_init sets it up (an input, pulled up).
static digitalio_digitalinout_obj_t sd_card_detect;
static bool sd_card_detect_ready;

static bool slot_has_card(void) {
    return !sd_card_detect_ready || common_hal_digitalio_digitalinout_get_value(&sd_card_detect) == DEFAULT_SD_CARD_INSERTED;
}
#else
static bool slot_has_card(void) {
    return true;
}
#endif

// A card at the host (its folder or its image) and, on a board with a card-detect switch, in the slot.
static bool card_present(void) {
    struct stat st;
    return slot_has_card() && ((stat(CARD_FOLDER, &st) == 0 && S_ISDIR(st.st_mode)) || (stat(CARD_IMAGE, &st) == 0 && S_ISREG(st.st_mode)));
}

static mp_obj_t simcard_open(void) {
    int err = card_open();
    if (err) {
        mp_raise_OSError(err);
    }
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


// ── The card for C: sdioio (common-hal/sdioio) and the automount ──

// In the slot and opened (true), or no card (false).
bool wasm_card_insert(void) {
    return card_present() && card_open() == 0;
}

uint32_t wasm_card_block_count(void) {
    return card ? card_blocks : 0;
}

bool wasm_card_read(uint8_t *dest, uint32_t block, uint32_t n) {
    return card_read(MP_OBJ_NULL, dest, block, n) == 0;
}

bool wasm_card_write(const uint8_t *src, uint32_t block, uint32_t n) {
    return card_write(MP_OBJ_NULL, src, block, n) == 0;
}

// ── The card in SD's SPI mode (js/devices/sd_spi.mjs: adafruit_sdcard over busio.SPI) ──

// The card's blocks, the image opened; 0 with no card in the slot.
__attribute__((export_name("wasm_card_spi_blocks")))
uint32_t wasm_card_spi_blocks(void) {
    return wasm_card_insert() ? card_blocks : 0;
}

// A block's 512 bytes in the image, for the device to read or write (writing: what it writes goes back to the
// host with the rest); 0 past the card's end.
__attribute__((export_name("wasm_card_spi_block")))
uint32_t wasm_card_spi_block(uint32_t block, uint32_t writing) {
    if (!card || block >= card_blocks) {
        return 0;
    }
    if (writing) {
        card_written = true;
    }
    return (uint32_t)(uintptr_t)(card + (size_t)block * CARD_BLOCK);
}

#ifdef DEFAULT_SD_CARD_DETECT
// CircuitPython 11's automount (shared-module/sdcardio/__init__.c), on a board with a card-detect pin (the Fruit
// Jam's): its detect pin read (an input, pulled up, in use from the start), and with a card in the slot the card
// mounted at /sd, its SPI pins (SD_SCK, SD_MOSI, SD_MISO) and SD_CS in use, as the chip starts (filesystem_init),
// then as the slot is watched (wasm_card_watch, and before each program); taken out, unmounted and its pins let go.
// Not with settings.toml's CIRCUITPY_SDCARD_USB = false, which leaves the pins free (for sdioio).  A card that
// doesn't start (none at the host, though the switch says one is in; its pins in use) isn't tried again until it's
// taken out.
#include "supervisor/port.h"
#include "supervisor/shared/settings.h"
#include "supervisor/filesystem.h"

static fs_user_mount_t sd_usermount;
static mp_vfs_mount_t sd_vfs;
static bool sd_automounted, sd_init_error;
static const mcu_pin_obj_t *const sd_pins[] = { DEFAULT_SD_SCK, DEFAULT_SD_MOSI, DEFAULT_SD_MISO, DEFAULT_SD_CS };

void wasm_card_detect_init(void) {
    sd_card_detect.base.type = &digitalio_digitalinout_type;
    common_hal_digitalio_digitalinout_construct(&sd_card_detect, DEFAULT_SD_CARD_DETECT);
    common_hal_digitalio_digitalinout_switch_to_input(&sd_card_detect, PULL_UP);
    sd_card_detect_ready = true;
}

// The card taken out: what a program wrote to it back to the host's folder (the card in the hand keeps it), and
// its image let go, so that put back in it's read from the host again.
static void card_eject(void) {
    wasm_card_export();
    free(card);
    card = NULL;
    card_written = false;
}

static void sd_unlink(void) {
    mp_vfs_mount_t **cur = &MP_STATE_VM(vfs_mount_table);
    while (*cur != NULL && *cur != &sd_vfs) {
        cur = &(*cur)->next;
    }
    if (*cur == &sd_vfs) {
        *cur = sd_vfs.next;
    }
    sd_vfs.next = NULL;
}

void wasm_card_automount(void) {
    static int8_t usb_enabled = -1;
    if (usb_enabled < 0) {
        bool setting = true;
        (void)settings_get_bool("CIRCUITPY_SDCARD_USB", &setting);
        usb_enabled = setting ? 1 : 0;
    }
    if (!usb_enabled) {
        return;
    }
    if (common_hal_digitalio_digitalinout_get_value(&sd_card_detect) != DEFAULT_SD_CARD_INSERTED) {
        sd_init_error = false;
        if (sd_automounted) {
            sd_unlink();
            f_umount(&sd_usermount.fatfs);
            for (size_t i = 0; i < MP_ARRAY_SIZE(sd_pins); i++) {
                reset_pin_number(sd_pins[i]->number);
            }
            sd_automounted = false;
            card_eject();
        }
        return;
    }
    if (sd_init_error || sd_automounted) {
        return;
    }
    for (size_t i = 0; i < MP_ARRAY_SIZE(sd_pins); i++) {
        if (!pin_number_is_free(sd_pins[i]->number)) {
            sd_init_error = true;
            return;
        }
    }
    if (!wasm_card_insert()) {
        sd_init_error = true;
        return;
    }
    fs_user_mount_t *vfs = &sd_usermount;
    memset(vfs, 0, sizeof(*vfs));
    vfs->base.type = &mp_fat_vfs_type;
    vfs->blockdev.flags = MP_BLOCKDEV_FLAG_NATIVE | MP_BLOCKDEV_FLAG_HAVE_IOCTL;
    vfs->blockdev.block_size = CARD_BLOCK;
    vfs->fatfs.drv = vfs;
    vfs->blockdev.readblocks[0] = mp_const_none;
    vfs->blockdev.readblocks[1] = (mp_obj_t)&vfs->blockdev;
    vfs->blockdev.readblocks[2] = (mp_obj_t)card_read;
    vfs->blockdev.writeblocks[0] = mp_const_none;
    vfs->blockdev.writeblocks[1] = (mp_obj_t)&vfs->blockdev;
    vfs->blockdev.writeblocks[2] = (mp_obj_t)card_write;
    vfs->blockdev.u.ioctl[0] = mp_const_none;
    vfs->blockdev.u.ioctl[1] = (mp_obj_t)&vfs->blockdev;
    vfs->blockdev.u.ioctl[2] = (mp_obj_t)card_ioctl;
    if (f_mount(&vfs->fatfs) != FR_OK) {
        sd_init_error = true;
        return;
    }
    for (size_t i = 0; i < MP_ARRAY_SIZE(sd_pins); i++) {
        claim_pin_for(sd_pins[i], &sd_usermount);
    }
    filesystem_set_concurrent_write_protection((supervisor_vfs_t *)vfs, true);
    filesystem_set_writable_by_usb((supervisor_vfs_t *)vfs, false);
    sd_vfs.str = "/sd";
    sd_vfs.len = 3;
    sd_vfs.obj = MP_OBJ_FROM_PTR(&sd_usermount);
    sd_vfs.next = MP_STATE_VM(vfs_mount_table);
    MP_STATE_VM(vfs_mount_table) = &sd_vfs;
    sd_automounted = true;
}

// A VM's start re-mounts CIRCUITPY (filesystem_init: the mount table CIRCUITPY's and the saves'): the automounted card
// back at /sd, as on a board, where its mount outlives each VM.
void wasm_card_relink(void) {
    if (sd_automounted) {
        sd_unlink();
        sd_vfs.next = MP_STATE_VM(vfs_mount_table);
        MP_STATE_VM(vfs_mount_table) = &sd_vfs;
    }
}

// The slot looked at: the automount's mount or unmount, and a card taken out let go (a program's own mount of it, by
// sdcardio or sdioio, then reads and writes nothing, as with a card pulled out of a board).
void wasm_card_check(void) {
    wasm_card_automount();
    if (card && !slot_has_card()) {
        card_eject();
    }
}

// CircuitPython 11 tries the automount at each path's lookup (extmod/vfs.c's mp_vfs_lookup_path) and as USB asks;
// here as the background tasks run, every 50 ms or so: a card put in or taken out is mounted or unmounted before a
// program looks at /sd.
void wasm_card_watch(void) {
    static uint64_t last;
    if (!sd_card_detect_ready) {
        return;
    }
    uint64_t now = port_get_raw_ticks(NULL);
    if (now - last < 51) {
        return;
    }
    last = now;
    wasm_card_check();
}
#endif
