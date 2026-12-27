// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/raspberry_pi_pico2_w.mjs — the Raspberry Pi Pico 2 W's parts on the bus.
//
// The board itself is little more than the RP2350A and the CYW43439 (Wi-Fi, the network bridge);
// what it has of its own:
//   LED              the green LED, on the CYW43439's GPIO0 (board.LED, CircuitPython's CYW0)
//   VBUS_SENSE       the CYW43439's GPIO2: high while USB powers the board (CYW2)
//   VOLTAGE_MONITOR  VSYS / 3 on GPIO29 (board.A3): about 4.75 V on USB (5 V through the
//                    Schottky diode), a battery's voltage on VSYS otherwise
//   SMPS_MODE        the CYW43439's GPIO1 (CYW1): an output (the regulator's mode), nothing to see
// Everything else is the 40-pin header (GP0-GP22, GP26-GP28) for parts of one's own; board.I2C()
// is on GP5 (SCL) and GP4 (SDA), board.SPI() on GP18 (SCK), GP19 (MOSI) and GP16 (MISO), board.UART()
// on GP0 (TX) and GP1 (RX).

import { LED } from '../devices/led.mjs';
import { AnalogSource } from '../devices/analog.mjs';

export const PINS = { led: 30, smpsMode: 31, vbusSense: 32, vsys: 29, sda: 4, scl: 5 };
/** The header's GPIOs, as the board names them. */
export const HEADER = [...Array.from({ length: 23 }, (_, i) => [`GP${i}`, i]), ['GP26_A0', 26], ['GP27_A1', 27], ['GP28_A2', 28]];
const USB_VSYS = 4.75;              // 5 V through the board's Schottky diode

/** VBUS_SENSE: the level the CYW43439 sees on its GPIO2 (high on USB power). */
class VbusSense {
    constructor(pin, usb) { this.pin = pin; this.usb = usb; this._bus = null; }
    // Driven every frame as well: at attach the pins' memory may not be there yet.
    attach(bus) { this._bus = bus; this.tick(); }
    tick() { this._bus?.drivePin(this.pin, this.usb ? 1 : 0); }
    set(usb) { this.usb = usb; this.tick(); }
}

/**
 * @param {object} [o]
 *   usb        powered by USB (VBUS_SENSE high, VSYS about 4.75 V), or not (a battery on VSYS)
 *   battery    the battery's voltage on VSYS when not on USB
 */
export function attachBoard(bus, o = {}) { return attachPico(bus, PINS, o); }

/** A Pico's own parts (the LED, VBUS_SENSE, the VSYS monitor) on the pins given: the Pico 2 W's above, the
 *  Pico 2's (js/boards/raspberry_pi_pico2.mjs) on its GPIOs. */
export function attachPico(bus, pins, { usb = true, battery = 3.7 } = {}) {
    const led = bus.addPinDevice(new LED(pins.led));
    const vbus = bus.addPinDevice(new VbusSense(pins.vbusSense, usb));
    const vsys = bus.addPinDevice(new AnalogSource(pins.vsys, (usb ? USB_VSYS : battery) / 3));
    const power = {
        usb, battery,
        /** USB power (true) or a battery of `volts` on VSYS. */
        set(onUsb, volts = this.battery) {
            this.usb = onUsb; this.battery = volts;
            vbus.set(onUsb);
            vsys.set((onUsb ? USB_VSYS : volts) / 3);
        },
        get vsys() { return this.usb ? USB_VSYS : this.battery; },
    };
    return { led, vbus, vsys, power };
}
