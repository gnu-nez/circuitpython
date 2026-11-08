// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/adafruit_feather_rp2040_rfm.mjs — the Feather RP2040 RFM's parts
// (ports/raspberrypi/boards/adafruit_feather_rp2040_rfm/pins.c):
//   radio    RFM95 (SX1276 LoRa) on board.SPI() (SCK GP14, MOSI GP15, MISO GP8):
//            RFM_CS GP16, RFM_RST GP17, RFM_IO0 (DIO0) GP21 (js/devices/sx1276.mjs)
//   pixel    NeoPixel on GP4;  LED  red LED on GP13;  BUTTON (BOOT) on GP7, to GND

import { SX1276, sharedLoRaAir } from '../devices/sx1276.mjs';
import { Button } from '../devices/button.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { LED } from '../devices/led.mjs';

export const PINS = { sck: 14, mosi: 15, miso: 8, rfmCs: 16, rfmRst: 17, rfmIo0: 21, neopixel: 4, led: 13, button: 7, sda: 2, scl: 3 };

/** air: the LoRa air this board's radio is on (the process's shared one by default; the page makes its own). */
export function attachBoard(bus, { air = sharedLoRaAir, name = null } = {}) {
    const radio = bus.addSPI(bus.addPinDevice(new SX1276({ cs: PINS.rfmCs, reset: PINS.rfmRst, dio0: PINS.rfmIo0, clock: PINS.sck, air, name })));
    const pixels = bus.addPinDevice(new NeoPixelStrip(PINS.neopixel, 1));
    const led = bus.addPinDevice(new LED(PINS.led));
    const button = bus.addPinDevice(new Button(PINS.button, { activeLow: true }));
    return { radio, pixels, led, button };
}
