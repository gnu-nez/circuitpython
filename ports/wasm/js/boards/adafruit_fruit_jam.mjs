// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/adafruit_fruit_jam.mjs — the Adafruit Fruit Jam's parts on the bus.
//
//   LED        the red LED on GPIO29, lit while the pin is low (its anode on 3.3 V); the IR receiver shares the pin
//   NEOPIXEL   five NeoPixels on GPIO32
//   BUTTON1-3  GPIO0 (also BOOT), GPIO4, GPIO5: to ground, pulled up
//   DVI        the HSTX's DVI port (GPIO12-19) and its monitor, whose EDID answers on the board's I2C bus (GPIO20 SDA,
//              GPIO21 SCL) at 0x50: CircuitPython starts board.DISPLAY at boot when it does
//   USB host   GPIO1 (D+), GPIO2 (D-), through the board's hub; its 5 V switch on GPIO11
// Still to come (TODO A): the TLV320DAC3100 audio (I2S on GPIO24-27, its reset GPIO22), the SD card (GPIO34-39, card
// detect GPIO33), the ESP32-C6 co-processor.

import { LED } from '../devices/led.mjs';
import { Button } from '../devices/button.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { DVIMonitor, DviEdid } from '../devices/dvi_monitor.mjs';

export const PINS = { led: 29, neopixel: 32, buttons: { BUTTON1: 0, BUTTON2: 4, BUTTON3: 5 }, sda: 20, scl: 21, usbPower: 11, periphReset: 22 };

/**
 * @param {object} [o]
 *   monitor   the DVI monitor: 'hd' (1080p: the board starts at 720x400), 'vga' (4:3: 640x480), 'none' (no display
 *             at boot unless settings.toml's CIRCUITPY_PICODVI_ENABLE = "always")
 */
export function attachBoard(bus, { monitor = 'hd' } = {}) {
    const led = bus.addPinDevice(new LED(PINS.led, { activeLow: true }));
    const pixels = bus.addPinDevice(new NeoPixelStrip(PINS.neopixel, 5));
    const buttons = {};
    for (const [name, pin] of Object.entries(PINS.buttons)) buttons[name] = bus.addPinDevice(new Button(pin));
    const dvi = bus.addPinDevice(new DVIMonitor());
    const edid = bus.addI2C(0x50, new DviEdid(monitor === 'none' ? null : monitor));
    return { led, pixels, buttons, dvi, edid };
}
