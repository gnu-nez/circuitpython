// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/circuitplayground_bluefruit.mjs — the Circuit Playground
// Bluefruit's parts (ports/nordic/boards/circuitplayground_bluefruit/pins.c):
// the same as the Circuit Playground Express's (the CPX's board module
// attaches them), on the nRF52840's pins, with no IR and with BLE (_bleio;
// the page's Bluetooth card).  P0_n is pin n, P1_n is 32 + n.
//   LIS3DH  internal I2C (ACCELEROMETER_SCL P1_12, SDA P1_10), INT1 P1_13
//   buttons A P1_02, B P1_15 (to 3V);  slide switch P1_06;  NeoPixels (10) P0_13
//   LED P1_14;  light A8 P0_28;  temperature A9 P0_31;  microphone CLK P0_17, DATA P0_16
//   speaker P0_26 (audiopwmio), SPEAKER_ENABLE P1_04;  touch A1-A6, TX
//   I2C (board.I2C) SCL A4 P0_04, SDA A5 P0_05

import { attachBoard as attachCircuitPlayground, attachPart as attachCpPart, PARTS } from './circuitplayground_express.mjs';

const P0 = (n) => n, P1 = (n) => 32 + n;

export const PINS = {
    accelSda: P1(10), accelScl: P1(12), accelInt1: P1(13), accelAddress: 0x19,
    buttons: { A: P1(2), B: P1(15) },
    slideSwitch: P1(6),
    neopixel: P0(13),
    led: P1(14),
    light: P0(28),
    temperature: P0(31),
    touch: { A1: P0(2), A2: P0(29), A3: P0(3), A4: P0(4), A5: P0(5), A6: P0(30), TX: P0(14) },
    speaker: P0(26), speakerEnable: P1(4),
    micClock: P0(17), micData: P0(16),
    sda: P0(5), scl: P0(4),
};

export const PADS = { AUDIO: P0(26), A1: P0(2), A2: P0(29), A3: P0(3), A4: P0(4), A5: P0(5), A6: P0(30), TX: P0(14) };
export { PARTS };

// The board view's names for the CPX's pad positions (the same footprint).
export const VIEW = {
    alt: 'Adafruit Circuit Playground Bluefruit',
    padLabels: { A0: 'AUDIO · A0 · D12 · P0_26', A1: 'A1 · D6 · SCK · P0_02', A2: 'A2 · D9 · MISO · P0_29', A3: 'A3 · D10 · MOSI · P0_03',
        A4: 'A4 · SCL · D3 · P0_04', A5: 'A5 · SDA · D2 · P0_05', A6: 'A6 · RX · D0 · P0_30', A7: 'TX · D1 · P0_14' },
    partLabels: [[[50.0, 46.5], 'LIGHT · A8 · P0_28'], [[94.2, 44.2], 'TEMPERATURE · A9 · P0_31'], [[100.8, 98.3], 'MICROPHONE · P0_17/P0_16'],
        [[49.2, 88.3], 'SPEAKER · P0_26']],
    touchKeys: { A7: 'TX' },
};

export function attachBoard(bus, options = {}) {
    const devices = attachCircuitPlayground(bus, { ...options, pins: PINS, pads: PADS });
    devices.view = VIEW;        // the same object: an auto-attached Crickit lands on it
    return devices;
}

export function attachPart(bus, kind, pads = []) { return attachCpPart(bus, kind, pads, PADS); }
