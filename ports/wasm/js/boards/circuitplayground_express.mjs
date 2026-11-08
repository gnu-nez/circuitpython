// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/circuitplayground_express.mjs — everything on the Adafruit
// Circuit Playground Express that isn't the SAMD21, on the chip's pins
// (CircuitPython's boards/circuitplayground_express/pins.c; PAxx = xx,
// PBxx = 32 + xx):
//
//   accel    LIS3DH at 0x19 on its own I2C (SDA PA00, SCL PA01), INT1 -> PA13
//   buttons  A PA28, B PA14 (to 3.3 V, pulled down: pressed reads True)
//   switch   PA15 (True to the left)
//   pixels   10 NeoPixels on PB23 (always powered)
//   LED      red LED on PA17 (D13)
//   light    phototransistor on PA11 (A8)
//   temp     10 kΩ NTC thermistor on PA09 (A9), high side, 10 kΩ series
//   touch    A1-A7: PA05 PA06 PA07 PB03 PB02 PB09 PB08 (A0 is the speaker)
//   speaker  A0 (PA02, DAC), enable PA30
//   mic      PDM microphone: clock PA10, data PA08 (js/devices/microphone.mjs)
//   IR       receiver on PA12 (IR_RX), LED on PA23 (IR_TX): pulse trains (js/devices/ir.mjs)

import { LIS3DH } from '../devices/lis3dh.mjs';
import { Button } from '../devices/button.mjs';
import { SlideSwitch } from '../devices/switch.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { LED } from '../devices/led.mjs';
import { LightSensor, Thermistor } from '../devices/analog.mjs';
import { Microphone } from '../devices/microphone.mjs';
import { TouchPad } from '../devices/touchpad.mjs';
import { RotaryEncoder } from '../devices/encoder.mjs';
import { IRReceiver, IRTransmitter } from '../devices/ir.mjs';
import { SeesawCrickit } from '../devices/crickit.mjs';

const PA = (n) => n, PB = (n) => 32 + n;

export const PINS = {
    accelSda: PA(0), accelScl: PA(1), accelInt1: PA(13), accelAddress: 0x19,
    buttons: { A: PA(28), B: PA(14) },
    slideSwitch: PA(15),
    neopixel: PB(23),
    led: PA(17),
    light: PA(11),
    temperature: PA(9),
    touch: { A1: PA(5), A2: PA(6), A3: PA(7), A4: PB(3), A5: PB(2), A6: PB(9), A7: PB(8) },
    speaker: PA(2), speakerEnable: PA(30),
    micClock: PA(10), micData: PA(8),
    irRx: PA(12), irTx: PA(23),
    sda: PB(2), scl: PB(3),
};

/** pins / pads: the board's (the Circuit Playground Bluefruit passes its own;
 *  without pins.irRx there's no IR). */
export function attachBoard(bus, { orientation = 'face_up', light = 0.3, celsius = 22, strict = false, pins: PINS_ = PINS, pads = PADS } = {}) {
    const PINS = PINS_;
    const accel = bus.addI2C(PINS.accelAddress, new LIS3DH({ int1Pin: PINS.accelInt1 }), { bus: PINS.accelScl });
    accel.setOrientation(orientation);
    const buttons = {};
    for (const [k, pin] of Object.entries(PINS.buttons)) buttons[k] = bus.addPinDevice(new Button(pin, { activeLow: false }));
    const slideSwitch = bus.addPinDevice(new SlideSwitch(PINS.slideSwitch));
    const pixels = bus.addPinDevice(new NeoPixelStrip(PINS.neopixel, 10));
    const led = bus.addPinDevice(new LED(PINS.led));
    const lightSensor = bus.addPinDevice(new LightSensor(PINS.light, light));
    const thermistor = bus.addPinDevice(new Thermistor(PINS.temperature, celsius));
    // The PDM microphone: audiobusio.PDMIn records from it (js/devices/microphone.mjs).
    const microphone = bus.addPinDevice(new Microphone({ level: 0.02 }));
    const touch = {};
    for (const [k, pin] of Object.entries(PINS.touch)) {
        touch[k] = bus.addReadListener(bus.addPinDevice(new TouchPad(pin)));
    }
    const irReceiver = PINS.irRx === undefined ? null : bus.addPinDevice(new IRReceiver(PINS.irRx));
    const irLed = PINS.irTx === undefined ? null : bus.addPinDevice(new IRTransmitter(PINS.irTx));
    const devices = { accel, buttons, slideSwitch, pixels, led, light: lightSensor, thermistor, microphone, touch, irReceiver, irLed,
        // the board's pads, and parts wired to them (the page's Parts card)
        pads, attachPart: (kind, padNames = []) => attachPart(bus, kind, padNames, pads) };
    // Auto-attach (DECISIONS.md D7): a program that looks for a Crickit (its
    // seesaw at 0x49 on the CPX's I2C, A4/A5) gets one, and the console says
    // so.  A scan doesn't count.  strict: no auto-attaching (the address answers as absent).
    bus.i2cFallback = (address, busId, { scan = false } = {}) => {
        if (strict || scan || address !== 0x49 || busId !== PINS.scl || devices.crickit) return null;
        devices.crickit = attachPart(bus, 'crickit', [], pads);
        bus.announce('[sim] auto-attached a Crickit (its seesaw at I2C 0x49): the program looked for one');
        return devices.crickit;
    };
    return devices;
}

// Parts a user can wire to the pads (the page's Parts card, MCP's attach).
export const PADS = { A0: PA(2), A1: PA(5), A2: PA(6), A3: PA(7), A4: PB(3), A5: PB(2), A6: PB(9), A7: PB(8) };
export const PARTS = {
    rotary_encoder: { label: 'Rotary encoder', pins: 2, help: 'A and B on two pads (the common pin to GND); a third pad for its push switch, if wired' },
    crickit: { label: 'Crickit', pins: 0, help: 'the CPX sits on it: its seesaw at I2C 0x49 on SDA A5 / SCL A4' },
};

/** Wire a part to pads: attachPart(bus, 'rotary_encoder', ['A2', 'A3']), attachPart(bus, 'crickit', []). */
export function attachPart(bus, kind, pads = [], padMap = PADS) {
    const gpio = pads.map((p) => {
        const g = padMap[String(p).toUpperCase()];
        if (g === undefined) throw new Error(`no pad ${p}; pads: ${Object.keys(padMap).join(' ')}`);
        return g;
    });
    if (kind === 'rotary_encoder') {
        if (gpio.length !== 2 && gpio.length !== 3) throw new Error('a rotary encoder needs two pads (A and B), and a third for its push switch if wired');
        const enc = new RotaryEncoder(gpio[0], gpio[1], { switchPin: gpio[2] ?? null });
        enc.pads = pads.map((p) => String(p).toUpperCase());
        bus.addReadListener(bus.addPinDevice(enc));
        return enc;
    }
    if (kind === 'crickit') {
        // The Crickit's amplifier takes the CPX's A0 (its DAC, where audioio plays)
        // to the Speaker terminal, and it's powered by the Crickit: sound plays
        // without the CPX's own SPEAKER_ENABLE.
        (bus.speakerOutputs ||= []).push(() => true);
        const crickit = bus.addI2C(0x49, new SeesawCrickit(), { bus: PINS.scl });
        crickit.pads = [];
        return crickit;
    }
    throw new Error(`unknown part ${kind}; parts: ${Object.keys(PARTS).join(', ')}`);
}
