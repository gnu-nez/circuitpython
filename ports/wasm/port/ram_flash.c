// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/ram_flash.c — the "internal flash" CircuitPython's own filesystem code (supervisor/shared/
// flash.c and filesystem.c) puts CIRCUITPY on (a FAT drive,
// as on a board).  The flash is a RAM image in linear
// memory (WASM_FAT_DRIVE_KB, 2 MB unless set); the host can read and write it (fat_image_addr/size).
// A board with a saves partition (CIRCUITPY_SAVES_PARTITION_SIZE: the Fruit Jam's 2 MB, mounted at /saves):
// CircuitPython's filesystem code puts it at the flash's start and CIRCUITPY after it; the image keeps CIRCUITPY
// first and the saves after it (the flash's blocks mapped so), so the image the host saves or a computer opens is
// CIRCUITPY's, with the saves kept beyond it.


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

#define SAVES_BLOCKS (CIRCUITPY_SAVES_PARTITION_SIZE / BLOCK)
#define CIRCUITPY_BLOCKS (sizeof(image) / BLOCK - SAVES_BLOCKS)

// A flash block's place in the image (the saves' blocks after CIRCUITPY's).
static uint8_t *block_at(uint32_t block_num) {
    if (block_num < SAVES_BLOCKS) {
        return image + (CIRCUITPY_BLOCKS + block_num) * BLOCK;
    }
    return image + (block_num - SAVES_BLOCKS) * BLOCK;
}

mp_uint_t supervisor_flash_read_blocks(uint8_t *dest, uint32_t block_num, uint32_t num_blocks) {
    if ((block_num + num_blocks) * BLOCK > sizeof(image)) {
        return 1;
    }
    for (uint32_t i = 0; i < num_blocks; i++) {
        memcpy(dest + i * BLOCK, block_at(block_num + i), BLOCK);
    }
    return 0;
}

mp_uint_t supervisor_flash_write_blocks(const uint8_t *src, uint32_t block_num, uint32_t num_blocks) {
    if ((block_num + num_blocks) * BLOCK > sizeof(image)) {
        return 1;
    }
    for (uint32_t i = 0; i < num_blocks; i++) {
        memcpy(block_at(block_num + i), src + i * BLOCK, BLOCK);
    }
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

// Is the saves partition blank (a drive made without it: port_step.c formats it)?
bool wasm_saves_blank(void) {
    #if CIRCUITPY_SAVES_PARTITION_SIZE > 0
    const uint8_t *s = block_at(0);
    for (size_t i = 0; i < BLOCK; i++) {
        if (s[i]) {
            return false;
        }
    }
    return true;
    #else
    return false;
    #endif
}

__attribute__((export_name("fat_image_writes")))
uint32_t fat_image_writes(void) {
    return image_writes;
}

__attribute__((export_name("fat_image_size")))
uint32_t fat_image_size(void) {
    return sizeof(image);
}

// The saves partition's bytes at the image's end (0: none), for the host fitting an image made for a smaller flash.
__attribute__((export_name("fat_saves_size")))
uint32_t fat_saves_size(void) {
    return CIRCUITPY_SAVES_PARTITION_SIZE;
}

