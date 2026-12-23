// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
//
// SPDX-License-Identifier: MIT

// unicornmatrix on the RP2040 / RP2350: set the column driver chips up (by
// hand, as Pimoroni's drivers do), then stream the bitstream with an rp2pio
// state machine: Pimoroni's program at the system clock, the bitstream looped
// by DMA as 32-bit words (background_write).

#include "py/mperrno.h"
#include "py/runtime.h"
#include "hardware/gpio.h"
#include "pico/time.h"
#include "bindings/rp2pio/StateMachine.h"
#include "shared-bindings/unicornmatrix/UnicornMatrix.h"

static void put(uint pin, bool value) {
    gpio_put(pin, value);
    busy_wait_us_32(10);
}

// Full output current in every driver chip: the register value clocked into
// all of them, the last one latched (Pimoroni's init).
static void init_drivers(unicornmatrix_unicornmatrix_obj_t *self) {
    uint clock = self->column_clock->number, data = self->column_data->number;
    uint latch = data + 1, blank = data + 2, row0 = self->row_bit_0->number;
    uint pins[] = { clock, data, latch, blank, row0, row0 + 1, row0 + 2, row0 + 3 };
    for (size_t i = 0; i < MP_ARRAY_SIZE(pins); i++) {
        gpio_init(pins[i]);
        gpio_set_dir(pins[i], GPIO_OUT);
        gpio_put(pins[i], i == 3 || i >= 4);    // blank high, rows high (no row shown), the rest low
    }
    const uint16_t reg = 0b1111111111001110;
    for (int chip = 0; chip < self->driver_chips; chip++) {
        for (int i = 0; i < 16; i++) {
            put(data, reg & (1u << (15 - i)));
            put(clock, true);
            put(clock, false);
            if (chip == self->driver_chips - 1 && i == 4) {
                gpio_put(latch, true);
            }
        }
    }
    gpio_put(latch, false);
    put(blank, false);
    put(blank, true);
    for (size_t i = 0; i < MP_ARRAY_SIZE(pins); i++) {
        gpio_deinit(pins[i]);                   // free again, for the state machine to claim
    }
}

void common_hal_unicornmatrix_unicornmatrix_start(unicornmatrix_unicornmatrix_obj_t *self) {
    init_drivers(self);
    size_t len;
    const uint16_t *program = unicornmatrix_program(self, &len);
    rp2pio_statemachine_obj_t *sm = &self->port.state_machine;
    sm->base.type = &rp2pio_statemachine_type;
    common_hal_rp2pio_statemachine_construct(sm,
        program, len,
        0,                                      // the system clock, as Pimoroni's divider of 1
        NULL, 0,                                // init
        NULL, 0,                                // may_exec
        self->row_bit_0, 4, PIO_PINMASK32_FROM_VALUE(0xF), PIO_PINMASK32_FROM_VALUE(0xF),       // out: the row bits, high
        NULL, 0, PIO_PINMASK32_NONE, PIO_PINMASK32_NONE,                                       // in
        self->column_data, 3, PIO_PINMASK32_FROM_VALUE(0b100), PIO_PINMASK32_FROM_VALUE(0b111), // set: data, latch, blank (high)
        self->column_clock, 1, false, PIO_PINMASK32_NONE, PIO_PINMASK32_FROM_VALUE(1),         // side-set: the clock
        true,                                   // side-set enable (.side_set 1 opt)
        NULL, PULL_NONE,                        // jmp pin
        PIO_PINMASK_NONE,                       // wait gpio pins
        true,                                   // exclusive pin use
        true, 32, true,                         // autopull 32 bits, shifting right: low byte first
        false,                                  // wait for TX stall
        false, 32, true,                        // RX (unused)
        false,                                  // not user-interruptible
        0, 24,                                  // wrap target, wrap (the program's last instruction)
        PIO_ANY_OFFSET,
        PIO_FIFO_TYPE_DEFAULT,
        PIO_MOV_STATUS_DEFAULT, PIO_MOV_N_DEFAULT);
    sm->loop_write_buf_info.obj = MP_OBJ_NULL;  // (the bitstream is on the port heap: nothing for the VM's GC to keep)
    sm->loop_write_buf_info.info.buf = self->bits;
    sm->loop_write_buf_info.info.len = self->bits_len;
    sm->loop_write_buf_info.info.typecode = 'I';
    if (!common_hal_rp2pio_statemachine_background_write(sm, 4, false)) {
        mp_raise_OSError(MP_EIO);
    }
}

void common_hal_unicornmatrix_unicornmatrix_stop(unicornmatrix_unicornmatrix_obj_t *self) {
    rp2pio_statemachine_obj_t *sm = &self->port.state_machine;
    if (!common_hal_rp2pio_statemachine_deinited(sm)) {
        common_hal_rp2pio_statemachine_stop_background_write(sm);
        common_hal_rp2pio_statemachine_deinit(sm);
    }
}
