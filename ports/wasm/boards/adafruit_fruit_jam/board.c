// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// Adafruit Fruit Jam, simulated: what CircuitPython's own board.c does (ports/raspberrypi/boards/adafruit_fruit_jam/
// board.c).  The I2S DAC's reset (PERIPH_RESET, GPIO22) is pulsed low and then held high, the USB host port's 5 V
// switch (GPIO11) is held on, both through every reset of those pins; the USB host port starts on GPIO1 and GPIO2;
// and the DVI display starts when a monitor answers (picodvi_autoconstruct: CircuitPython's own).

#include "supervisor/board.h"
#include "common-hal/microcontroller/Pin.h"
#include "common-hal/picodvi/__init__.h"
#include "shared-bindings/usb_host/Port.h"
#include "port/constants.h"
#include "port/ffi_imports.h"
#include "port/hal.h"
#include "port/port_memory.h"
#include "py/mphal.h"

#define I2S_RESET_PIN_NUMBER 22

static void drive(uint8_t pin, bool value) {
    uint8_t *slot = gpio_slot(pin);
    slot[GPIO_DIRECTION] = HAL_DIR_OUTPUT;
    slot[GPIO_VALUE] = value ? 1 : 0;
    slot[GPIO_ROLE] = ROLE_DIGITAL_OUT;
    ffi_notify(NOTIFY_PIN_CHANGED, pin, slot[GPIO_VALUE], NOTIFY_DRIVEN);
}

bool board_reset_pin_number(uint8_t pin_number) {
    if (pin_number == DEFAULT_USB_HOST_5V_POWER->number || pin_number == I2S_RESET_PIN_NUMBER) {
        drive(pin_number, true);
        return true;
    }
    return false;
}

void board_init(void) {
    drive(I2S_RESET_PIN_NUMBER, false);
    mp_hal_delay_us(1);
    board_reset_pin_number(I2S_RESET_PIN_NUMBER);
    board_reset_pin_number(DEFAULT_USB_HOST_5V_POWER->number);
    common_hal_usb_host_port_construct(DEFAULT_USB_HOST_DATA_PLUS, DEFAULT_USB_HOST_DATA_MINUS);
    picodvi_autoconstruct();
}
