// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// spitarget.SPITarget: the packet load_packet loads is clocked by a controller part (the host writes its bytes
// into mosi_packet and takes miso_packet's), as the SAMD port's DMA does.

#include "py/runtime.h"
#include "common-hal/spitarget/SPITarget.h"
#include "shared-bindings/spitarget/SPITarget.h"
#include "shared-bindings/microcontroller/Pin.h"
#include "port/hw_imports.h"
#include "port/budget.h"

extern int32_t wasm_suspend(uint32_t ms);      // (port/vm_abort.c: JSPI, where the host has it)

void common_hal_spitarget_spi_target_construct(spitarget_spi_target_obj_t *self,
    const mcu_pin_obj_t *sck, const mcu_pin_obj_t *mosi, const mcu_pin_obj_t *miso, const mcu_pin_obj_t *ss) {
    claim_pin(sck);
    claim_pin(mosi);
    claim_pin(miso);
    claim_pin(ss);
    self->sck = sck;
    self->mosi = mosi;
    self->miso = miso;
    self->ss = ss;
    self->running = false;
    self->host_id = hw_spi_target_open(sck->number, mosi->number, miso->number, ss->number);
}

bool common_hal_spitarget_spi_target_deinited(spitarget_spi_target_obj_t *self) {
    return self->host_id == 0;
}

void common_hal_spitarget_spi_target_deinit(spitarget_spi_target_obj_t *self) {
    if (common_hal_spitarget_spi_target_deinited(self)) {
        return;
    }
    hw_spi_target_close(self->host_id);
    reset_pin_number(self->sck->number);
    reset_pin_number(self->mosi->number);
    reset_pin_number(self->miso->number);
    reset_pin_number(self->ss->number);
    self->host_id = 0;
}

void common_hal_spitarget_spi_target_transfer_start(spitarget_spi_target_obj_t *self,
    uint8_t *mosi_packet, const uint8_t *miso_packet, size_t len) {
    if (self->running) {
        mp_raise_RuntimeError(MP_ERROR_TEXT("Async SPI transfer in progress on this bus, keep awaiting."));   // (the SAMD port's)
    }
    self->running = true;
    hw_spi_target_start(self->host_id, mosi_packet, miso_packet, len);
}

bool common_hal_spitarget_spi_target_transfer_is_finished(spitarget_spi_target_obj_t *self) {
    if (hw_spi_target_finished(self->host_id)) {
        return true;
    }
    // (wait_transfer polls here in a C loop that doesn't return to the host: with JSPI, a frame goes by once the
    // frame's budget is spent, so the page runs while a program waits for a transfer.)
    if (budget_soft_expired() && wasm_suspend(0)) {
        budget_frame_start();
    }
    return false;
}

int common_hal_spitarget_spi_target_transfer_close(spitarget_spi_target_obj_t *self) {
    if (!self->running) {
        return 0;
    }
    self->running = false;
    hw_spi_target_end(self->host_id);
    return 0;
}
