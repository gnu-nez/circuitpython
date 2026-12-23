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
//   audio      a TLV320DAC3100 (I2C 0x18, its RESET on PERIPH_RESET, GPIO22, with the ESP32-C6's), fed I2S (I2S_BCLK
//              GPIO26, I2S_WS GPIO27, I2S_DIN GPIO24; I2S_MCLK GPIO25), to the headphone jack and the speaker: what
//              the page hears of the I2S sound is what the DAC's registers let through (audioGain)
// Still to come: the SD card (GPIO34-39, card detect GPIO33), the ESP32-C6 co-processor.

import { LED } from '../devices/led.mjs';
import { Button } from '../devices/button.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { DVIMonitor, DviEdid } from '../devices/dvi_monitor.mjs';
import { TLV320DAC3100 } from '../devices/tlv320dac3100.mjs';

export const PINS = { led: 29, neopixel: 32, buttons: { BUTTON1: 0, BUTTON2: 4, BUTTON3: 5 }, sda: 20, scl: 21, usbPower: 11, periphReset: 22,
    i2sData: 24, i2sMclk: 25, i2sBclk: 26, i2sWs: 27 };

/**
 * @param {object} [o]
 *   headphones  headphones in the jack (the DAC's headset detection finds them)
 *   monitor   the DVI monitor: 'hd' (1080p: the board starts at 720x400), 'vga' (4:3: 640x480), 'none' (no display
 *             at boot unless settings.toml's CIRCUITPY_PICODVI_ENABLE = "always")
 */
export function attachBoard(bus, { monitor = 'hd', headphones = false } = {}) {
    const led = bus.addPinDevice(new LED(PINS.led, { activeLow: true }));
    const pixels = bus.addPinDevice(new NeoPixelStrip(PINS.neopixel, 5));
    const buttons = {};
    for (const [name, pin] of Object.entries(PINS.buttons)) buttons[name] = bus.addPinDevice(new Button(pin));
    const dvi = bus.addPinDevice(new DVIMonitor());
    const edid = bus.addI2C(0x50, new DviEdid(monitor === 'none' ? null : monitor));
    const dac = bus.addI2C(0x18, new TLV320DAC3100({ resetPin: PINS.periphReset, headset: headphones }));
    return { led, pixels, buttons, dvi, edid, dac };
}

/** How loud the page plays a sound by where it comes out (js/audio/sink.mjs): the I2S data pin's through the DAC, as
 *  its registers have it; anything else (the DVI port's sound) as it is. */
export function audioGain(dev, route) {
    return route === PINS.i2sData && dev.dac ? dev.dac.gain() : null;
}
