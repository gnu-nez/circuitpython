// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/boards/raspberry_pi_pico2.mjs — the Raspberry Pi Pico 2's parts on the bus.
//
// The Pico 2 W less its Wi-Fi chip: the parts the CYW43439 has on the Pico 2 W are the RP2350's own GPIOs here.
//   LED              the green LED on GP25 (board.LED)
//   VBUS_SENSE       GP24: high while USB powers the board
//   VOLTAGE_MONITOR  VSYS / 3 on GPIO29 (board.A3): about 4.75 V on USB (5 V through the Schottky diode), a
//                    battery's voltage on VSYS otherwise
//   SMPS_MODE        GP23: an output (the regulator's mode), nothing to see
// Everything else is the 40-pin header (GP0-GP22, GP26-GP28) for parts of one's own; board.I2C() is on GP5 (SCL)
// and GP4 (SDA), board.SPI() on GP18 (SCK), GP19 (MOSI) and GP16 (MISO), board.UART() on GP0 (TX) and GP1 (RX).

import { attachPico, HEADER } from './raspberry_pi_pico2_w.mjs';

export const PINS = { led: 25, smpsMode: 23, vbusSense: 24, vsys: 29, sda: 4, scl: 5 };
export { HEADER };

/** @param {object} [o] usb (powered by USB, or a battery on VSYS), battery (its voltage) */
export function attachBoard(bus, o = {}) { return attachPico(bus, PINS, o); }
