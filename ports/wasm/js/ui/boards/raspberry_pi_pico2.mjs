// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/raspberry_pi_pico2.mjs — the Raspberry Pi Pico 2's page: the Pico 2 W's (js/ui/boards/
// raspberry_pi_pico2_w.mjs) without the Wi-Fi chip and its antenna; the green LED on GP25.

import { mountPico } from './raspberry_pi_pico2_w.mjs';
import { PINS } from '../../boards/raspberry_pi_pico2.mjs';

export function mount(ctx) {
    return mountPico(ctx, { name: 'Raspberry Pi Pico 2', wifi: false });
}

export { PINS };
