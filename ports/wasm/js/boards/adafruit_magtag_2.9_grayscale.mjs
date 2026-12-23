// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/adafruit_magtag_2.9_grayscale.mjs — everything on the Adafruit
// MagTag 2.9" Grayscale that isn't the ESP32-S2, wired to the chip's pins
// (CircuitPython's boards/adafruit_magtag_2.9_grayscale/pins.c):
//
//   e-paper  on SPI (SCK 36, MOSI 35), CS 8, D/C 7, RST 6, BUSY 5:
//            SSD1680 (2025 edition, the default) or IL0373 (the original)
//   accel    LIS3DH at I2C 0x19 (SCL 34, SDA 33), INT1 -> GPIO9
//   buttons  A 15, B 14, C 12, D 11 (to ground; pulled up)
//   pixels   4 NeoPixels on GPIO1, powered while NEOPIXEL_POWER (21) is low
//   LED      red LED on GPIO13
//   light    light sensor on GPIO3 (A3)
//   battery  voltage monitor on GPIO4, through a 1:2 divider
//
// Used by the browser page (magtag.html) and the sim_tests.

import { TouchPad } from '../devices/touchpad.mjs';
import { PwmSpeaker } from '../devices/pwm-speaker.mjs';
import { SSD1680 } from '../devices/ssd1680.mjs';
import { IL0373 } from '../devices/il0373.mjs';
import { LIS3DH } from '../devices/lis3dh.mjs';
import { Button } from '../devices/button.mjs';
import { NeoPixelStrip } from '../devices/neopixel.mjs';
import { LED } from '../devices/led.mjs';
import { LightSensor, BatteryMonitor } from '../devices/analog.mjs';
import { EfuseKeys } from '../devices/efuse.mjs';

export const PINS = {
    panel: { busy: 5, reset: 6, dc: 7, cs: 8, mosi: 35, sck: 36 },
    accelAddress: 0x19, accelInt1: 9,
    buttons: { A: 15, B: 14, C: 12, D: 11 },
    neopixel: 1, neopixelPower: 21, led: 13, light: 3, battery: 4,
    d10: 10,                            // D10 (its JST port): a touch pad here, for touchio and alarm.touch
    speaker: 17, speakerEnable: 16,     // the speaker: PWM (pwmio, simpleio.tone), only while SPEAKER_ENABLE is high
};

/**
 * Attach the MagTag's devices to a HardwareBus.
 * @param {HardwareBus} bus
 * @param {object} [options] {panel: 'ssd1680' (2025 edition) or 'il0373'
 *   (the original MagTag); panelUserId (SSD1680: 0x44 FPC-7519 rev.b, the
 *   default; 0x00 the earlier SSD1680 panel); refreshMs, orientation,
 *   light (0..1), batteryVolts, efuse (an EfuseKeys to keep: a power cycle's chip)}
 */
export const PANELS = {
    ssd1680: 'SSD1680 (MagTag 2025 edition)',
    il0373: 'IL0373 (original MagTag)',
};

export function attachMagTag(bus, {
    panel: panelKind = 'ssd1680', panelUserId = 0x44, refreshMs = 1000, orientation = 'upright', light = 0.5, batteryVolts = 4.0,
    efuse = new EfuseKeys(),
} = {}) {
    if (!PANELS[panelKind]) throw new Error(`unknown MagTag panel ${panelKind}; known: ${Object.keys(PANELS).join(', ')}`);
    const panel = bus.addSPI(panelKind === 'il0373'
        ? new IL0373(PINS.panel, { refreshMs })
        : new SSD1680(PINS.panel, { userId: panelUserId, refreshMs }));
    const accel = bus.addI2C(PINS.accelAddress, new LIS3DH({ int1Pin: PINS.accelInt1 }));
    accel.setOrientation(orientation);
    const buttons = {};
    for (const [letter, pin] of Object.entries(PINS.buttons)) buttons[letter] = bus.addPinDevice(new Button(pin));
    const pixels = bus.addPinDevice(new NeoPixelStrip(PINS.neopixel, 4, { powerPin: PINS.neopixelPower, powerActiveLow: true }));
    const led = bus.addPinDevice(new LED(PINS.led));
    const lightSensor = bus.addPinDevice(new LightSensor(PINS.light, light));
    const battery = bus.addPinDevice(new BatteryMonitor(PINS.battery, batteryVolts));
    const speaker = bus.addPinDevice(new PwmSpeaker(PINS.speaker));
    const touch = { D10: bus.addPinDevice(new TouchPad(PINS.d10)) };
    efuse.attach(bus);                          // the ESP32-S2's eFuse key blocks (a chip's: kept across power cycles)
    return { panel, accel, buttons, pixels, led, light: lightSensor, battery, speaker, touch, efuse };
}

/** The registry's entry point (js/boards/index.mjs): every board module exports attachBoard. */
export const attachBoard = attachMagTag;
