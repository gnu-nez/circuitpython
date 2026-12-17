// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/pimoroni_galactic_unicorn.mjs — the Galactic Unicorn's parts, on
// the RP2040's GPIO numbers (Pimoroni's pins):
//   matrix   53x11 RGB (js/devices/galactic_unicorn.mjs): COLUMN_CLOCK 13, DATA 14, LATCH 15, BLANK 16, ROW_BIT_0..3 17-20
//   buttons  A 0, B 1, C 3, D 6, SLEEP 27, VOLUME up 7 / down 8, BRIGHTNESS (LUX) up 21 / down 26 (to GND, pulled up)
//   light    light sensor on GPIO28 (ADC 2)
//   speaker  I2S DATA 9, BCLK 10, LRCLK 11; amplifier enable 22
//   I2C      Qw/ST: SDA 4, SCL 5

import { GalacticUnicornMatrix } from '../devices/galactic_unicorn.mjs';
import { Button } from '../devices/button.mjs';
import { LightSensor } from '../devices/analog.mjs';

export const PINS = {
    buttons: { A: 0, B: 1, C: 3, D: 6, SLEEP: 27, VOLUME_UP: 7, VOLUME_DOWN: 8, LUX_UP: 21, LUX_DOWN: 26 },
    light: 28, ampEnable: 22, i2sData: 9, i2sBclk: 10, i2sLrclk: 11, sda: 4, scl: 5,
};

// The light sensor's reading in a lit room, as a fraction of the ADC's 65535: a real Galactic
// Unicorn (CircuitPython 10.3.2, 2026-12-16) read 416-448 in a room, 272 with a hand over the
// sensor, 1024 / 8866 / 56653 with a phone's flashlight brought closer: the room is low on the
// scale, and only a light close by fills it.
export const ROOM_LIGHT = 420 / 65535;

// kind: 'galactic' (53x11), 'cosmic' (32x32) or 'stellar' (16x16): the Unicorns share
// these pins and parts, and differ only in the matrix.
export function attachBoard(bus, { light = ROOM_LIGHT, kind = 'galactic' } = {}) {
    const matrix = bus.addPinDevice(new GalacticUnicornMatrix({ kind }));
    const buttons = {};
    for (const [k, pin] of Object.entries(PINS.buttons)) buttons[k] = bus.addPinDevice(new Button(pin, { activeLow: true }));
    const lightSensor = bus.addPinDevice(new LightSensor(PINS.light, light));
    return { matrix, buttons, light: lightSensor };
}
