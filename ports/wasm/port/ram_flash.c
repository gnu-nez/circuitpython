// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/ram_flash.c — the "internal flash" CircuitPython's own filesystem code (supervisor/shared/
// flash.c and filesystem.c) puts CIRCUITPY on, when the port is built with WASM_FAT_DRIVE=1 (a
// FAT drive, as on a board, instead of the host's folder).  The flash is a RAM image in linear
// memory (WASM_FAT_DRIVE_KB, 2 MB unless set); the host can read and write it (fat_image_addr/size).

#if WASM_FAT_DRIVE

#include <string.h>
#include "py/mpconfig.h"
#include "supervisor/flash.h"

#ifndef WASM_FAT_DRIVE_KB
#define WASM_FAT_DRIVE_KB 2048
#endif
#define BLOCK 512

static uint8_t image[WASM_FAT_DRIVE_KB * 1024];
static uint32_t image_writes;                 // block writes so far: the host saves the image after they settle

void supervisor_flash_init(void) {
}

uint32_t supervisor_flash_get_block_size(void) {
    return BLOCK;
}

uint32_t supervisor_flash_get_block_count(void) {
    return sizeof(image) / BLOCK;
}

mp_uint_t supervisor_flash_read_blocks(uint8_t *dest, uint32_t block_num, uint32_t num_blocks) {
    if ((block_num + num_blocks) * BLOCK > sizeof(image)) {
        return 1;
    }
    memcpy(dest, image + block_num * BLOCK, num_blocks * BLOCK);
    return 0;
}

mp_uint_t supervisor_flash_write_blocks(const uint8_t *src, uint32_t block_num, uint32_t num_blocks) {
    if ((block_num + num_blocks) * BLOCK > sizeof(image)) {
        return 1;
    }
    memcpy(image + block_num * BLOCK, src, num_blocks * BLOCK);
    image_writes++;
    return 0;
}

void port_internal_flash_flush(void) {
}

void supervisor_flash_release_cache(void) {
}

__attribute__((export_name("fat_image_addr")))
uintptr_t fat_image_addr(void) {
    return (uintptr_t)image;
}

// Is the image blank (nothing formatted yet: CircuitPython's filesystem_init will make a fresh drive)?
bool wasm_fat_image_blank(void) {
    for (size_t i = 0; i < BLOCK; i++) {
        if (image[i]) {
            return false;
        }
    }
    return true;
}

__attribute__((export_name("fat_image_writes")))
uint32_t fat_image_writes(void) {
    return image_writes;
}

__attribute__((export_name("fat_image_size")))
uint32_t fat_image_size(void) {
    return sizeof(image);
}

#endif // WASM_FAT_DRIVE
