// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// sdioio.SDCard, as the RP2's (ports/raspberrypi/common-hal/sdioio/SDCard.c: CircuitPython 11's PIO SDIO driver):
// 4 data pins, consecutive, or ValueError; at most 50 MHz asked; the SD clock the PIO makes, clk_sys / (4 * a
// divider of at least 1), so the frequency reported is the one asked, or clk_sys / 4 at most; the pins claimed; no
// card answering, the driver's error for the card's initialization (ACMD41, 0x17).  The card is the simulator's
// (port/sim_card.c), as sdcardio's: blocks of 512 bytes.

#include "py/mperrno.h"
#include "py/runtime.h"
#include "shared-bindings/sdioio/SDCard.h"
#include "shared-bindings/util.h"
#include "common-hal/microcontroller/Pin.h"
#include "extmod/vfs.h"

bool wasm_card_insert(void);          // port/sim_card.c
uint32_t wasm_card_block_count(void);
bool wasm_card_read(uint8_t *dest, uint32_t block, uint32_t n);
bool wasm_card_write(const uint8_t *src, uint32_t block, uint32_t n);
uint32_t wasm_cpu_frequency(void);       // common-hal/microcontroller/Processor.c: clk_sys

#define SDIO_MAX_FREQUENCY (50000000)
#define SD_CARD_ERROR_ACMD41 (0x17)

static void mark_deinit(sdioio_sdcard_obj_t *self) {
    self->num_data = 0;
}

void common_hal_sdioio_sdcard_construct(sdioio_sdcard_obj_t *self,
    const mcu_pin_obj_t *clock, const mcu_pin_obj_t *command,
    uint8_t num_data, const mcu_pin_obj_t **data, uint32_t frequency) {
    mark_deinit(self);
    if (num_data != 4) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("Number of data_pins must be %d, not %d"), 4, num_data);
    }
    for (size_t i = 1; i < num_data; i++) {
        if (data[i]->number != data[0]->number + i) {
            mp_raise_ValueError(MP_ERROR_TEXT("Data pins must be consecutive"));
        }
    }
    mp_arg_validate_int_max(frequency, SDIO_MAX_FREQUENCY, MP_QSTR_frequency);

    self->num_data = num_data;
    self->clock = clock->number;
    self->command = command->number;
    for (size_t i = 0; i < num_data; i++) {
        self->data[i] = data[i]->number;
    }
    claim_pin_for(clock, self);
    claim_pin_for(command, self);
    for (size_t i = 0; i < num_data; i++) {
        claim_pin_for(data[i], self);
    }

    if (!wasm_card_insert()) {
        reset_pin_number(self->clock);
        reset_pin_number(self->command);
        for (size_t i = 0; i < num_data; i++) {
            reset_pin_number(self->data[i]);
        }
        mark_deinit(self);
        mp_raise_OSError_msg_varg(MP_ERROR_TEXT("SDIO Init Error 0x%02x"), SD_CARD_ERROR_ACMD41);
    }
    float sys_hz = (float)wasm_cpu_frequency();
    float clk_div = sys_hz / (4.0f * (float)frequency);
    if (clk_div < 1.0f) {
        clk_div = 1.0f;
    }
    self->frequency = (uint32_t)(sys_hz / (4.0f * clk_div));
    self->capacity = wasm_card_block_count();
}

uint32_t common_hal_sdioio_sdcard_get_count(sdioio_sdcard_obj_t *self) {
    return self->capacity;
}

uint32_t common_hal_sdioio_sdcard_get_frequency(sdioio_sdcard_obj_t *self) {
    return self->frequency;
}

uint8_t common_hal_sdioio_sdcard_get_width(sdioio_sdcard_obj_t *self) {
    return self->num_data;
}

static void check_for_deinit(sdioio_sdcard_obj_t *self) {
    if (common_hal_sdioio_sdcard_deinited(self)) {
        raise_deinited_error();
    }
}

static void check_whole_block(mp_buffer_info_t *bufinfo) {
    if (bufinfo->len % 512) {
        mp_raise_ValueError_varg(MP_ERROR_TEXT("Buffer must be a multiple of %d bytes"), 512);
    }
}

mp_negative_errno_t sdioio_sdcard_readblocks(mp_obj_t self_in, uint8_t *buf, uint32_t start_block, uint32_t num_blocks) {
    (void)self_in;
    return wasm_card_read(buf, start_block, num_blocks) ? 0 : -MP_EIO;
}

mp_negative_errno_t sdioio_sdcard_writeblocks(mp_obj_t self_in, uint8_t *buf, uint32_t start_block, uint32_t num_blocks) {
    (void)self_in;
    return wasm_card_write(buf, start_block, num_blocks) ? 0 : -MP_EIO;
}

mp_negative_errno_t common_hal_sdioio_sdcard_readblocks(sdioio_sdcard_obj_t *self, uint32_t start_block, mp_buffer_info_t *bufinfo) {
    check_for_deinit(self);
    check_whole_block(bufinfo);
    return sdioio_sdcard_readblocks(MP_OBJ_FROM_PTR(self), bufinfo->buf, start_block, bufinfo->len / 512);
}

mp_negative_errno_t common_hal_sdioio_sdcard_writeblocks(sdioio_sdcard_obj_t *self, uint32_t start_block, mp_buffer_info_t *bufinfo) {
    check_for_deinit(self);
    check_whole_block(bufinfo);
    return sdioio_sdcard_writeblocks(MP_OBJ_FROM_PTR(self), bufinfo->buf, start_block, bufinfo->len / 512);
}

bool sdioio_sdcard_ioctl(mp_obj_t self_in, size_t cmd, size_t arg, mp_int_t *out_value) {
    sdioio_sdcard_obj_t *self = MP_OBJ_TO_PTR(self_in);
    (void)arg;
    *out_value = 0;
    switch (cmd) {
        case MP_BLOCKDEV_IOCTL_DEINIT:
        case MP_BLOCKDEV_IOCTL_SYNC:
            return true;
        case MP_BLOCKDEV_IOCTL_BLOCK_COUNT:
            *out_value = common_hal_sdioio_sdcard_get_count(self);
            return true;
        case MP_BLOCKDEV_IOCTL_BLOCK_SIZE:
            *out_value = 512;
            return true;
        default:
            return false;
    }
}

bool common_hal_sdioio_sdcard_configure(sdioio_sdcard_obj_t *self, uint32_t frequency, uint8_t bits) {
    (void)frequency;
    return bits == 0 || bits == self->num_data;
}

bool common_hal_sdioio_sdcard_deinited(sdioio_sdcard_obj_t *self) {
    return self->num_data == 0;
}

void common_hal_sdioio_sdcard_deinit(sdioio_sdcard_obj_t *self) {
    if (common_hal_sdioio_sdcard_deinited(self)) {
        return;
    }
    reset_pin_number(self->command);
    reset_pin_number(self->clock);
    for (size_t i = 0; i < self->num_data; i++) {
        reset_pin_number(self->data[i]);
    }
    mark_deinit(self);
}
