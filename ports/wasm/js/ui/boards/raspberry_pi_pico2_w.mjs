// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/raspberry_pi_pico2_w.mjs — the Raspberry Pi Pico 2 W's page: the board from above
// (USB on the left), its 40 pins coloured by their level, the green LED on the CYW43439, and the
// power: USB, or a battery on VSYS (VBUS_SENSE and VOLTAGE_MONITOR follow).

import { PINS } from '../../boards/raspberry_pi_pico2_w.mjs';

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };

// The header, as the board's pinout has it: pins 1-20 along one edge (GP0 first, by the USB),
// 40-21 along the other (VBUS first).  [label, gpio or null, what it is]
const EDGE_1_20 = [['GP0', 0], ['GP1', 1], ['GND'], ['GP2', 2], ['GP3', 3], ['GP4', 4, 'I2C SDA (board.I2C)'], ['GP5', 5, 'I2C SCL (board.I2C)'], ['GND'],
    ['GP6', 6], ['GP7', 7], ['GP8', 8], ['GP9', 9], ['GND'], ['GP10', 10], ['GP11', 11], ['GP12', 12], ['GP13', 13], ['GND'], ['GP14', 14], ['GP15', 15]];
const EDGE_40_21 = [['VBUS', null, 'USB 5 V'], ['VSYS', null, 'the supply (VOLTAGE_MONITOR reads it / 3)'], ['GND'], ['3V3_EN'], ['3V3(OUT)'], ['ADC_VREF'],
    ['GP28', 28, 'A2'], ['AGND'], ['GP27', 27, 'A1'], ['GP26', 26, 'A0'], ['RUN', null, 'reset (low)'], ['GP22', 22], ['GND'], ['GP21', 21], ['GP20', 20],
    ['GP19', 19], ['GP18', 18], ['GND'], ['GP17', 17], ['GP16', 16]];

export function mount(ctx) {
    return mountPico(ctx, { name: 'Raspberry Pi Pico 2 W', wifi: true });
}

/** A Pico's page: the Pico 2 W's (wifi: its CYW43439 and antenna, the LED on it), or the Pico 2's
 *  (js/ui/boards/raspberry_pi_pico2.mjs: the LED on GP25). */
export function mountPico({ board, dev, boardArea, controls }, { name, wifi }) {
    // 20 pins along each long edge, inside the board's ends; room above and below for their labels.
    // (The top row's labels rise above the pads, tilted, the longest (ADC_VREF, 3V3(OUT)) about 45 units: so
    // the board starts 84 down, and the view is tall enough for the bottom row's below it.)
    const W = 560, H = 312, x0 = 62, boardW = 448, boardH = 170, top = 84, pitch = (boardW - 32) / 19;
    const pads = [];
    const pad = (cx, cy, [label, gpio, what], n, above) => {
        const name = `pin ${n}: ${label}${what ? ` (${what})` : ''}`;
        pads.push({ gpio, label, n, what });
        return `<g class="pico-pad" data-i="${pads.length - 1}"><title>${name}</title>
            <rect x="${cx - 6}" y="${cy - 6}" width="12" height="12" rx="2" class="pico-pad-ring"/>
            <circle cx="${cx}" cy="${cy}" r="3.4" class="pico-pad-hole"/>
            <text x="${cx}" y="${above ? cy - 10 : cy + 10}" text-anchor="start" dominant-baseline="middle" class="pico-pin-label"
              transform="rotate(${above ? -70 : 70} ${cx} ${above ? cy - 10 : cy + 10})">${label}</text></g>`;
        // (Each label starts at its pad and runs away from the board, tilted: centred on its anchor,
        // its first half had dipped behind the board.)
    };
    let padsSvg = '';
    EDGE_40_21.forEach((p, i) => { padsSvg += pad(x0 + 16 + i * pitch, top + 8, p, 40 - i, true); });
    EDGE_1_20.forEach((p, i) => { padsSvg += pad(x0 + 16 + i * pitch, top + boardH - 8, p, i + 1, false); });
    boardArea.append(html(`<div id="boardWrap" style="flex-direction:column;align-items:center">
      <svg id="picoView" viewBox="0 0 ${W} ${H}" style="width:100%;max-width:720px" role="img" aria-label="${name}, seen from above">
        <style>
          .pico-pcb { fill: #1d6b3a; stroke: #0f4424; stroke-width: 1.5; }
          .pico-pad-ring { fill: #c9a94d; stroke: #8a6d22; stroke-width: .8; }
          .pico-pad-hole { fill: #2a2a2a; }
          .pico-pad.high .pico-pad-ring { fill: #ff9f1c; stroke: #b86a00; }
          .pico-pad.low .pico-pad-ring { fill: #5b6a7a; stroke: #39434e; }
          .pico-pin-label { font: 600 8.5px ui-monospace, monospace; fill: var(--fg); }
          .pico-silk { font: 700 13px system-ui, sans-serif; fill: #e9f3ec; }
          .pico-dim { font: 9px system-ui, sans-serif; fill: #cfe3d6; }
        </style>
        <rect x="${x0}" y="${top}" width="${boardW}" height="${boardH}" rx="10" class="pico-pcb"/>
        <!-- micro-USB, on the left edge -->
        <rect x="${x0 - 14}" y="${top + boardH / 2 - 22}" width="34" height="44" rx="4" fill="#b8bcc2" stroke="#7b8087"/>
        <rect x="${x0 - 10}" y="${top + boardH / 2 - 14}" width="12" height="28" rx="2" fill="#5d6168"/>
        <!-- BOOTSEL -->
        <rect x="${x0 + 44}" y="${top + 34}" width="26" height="22" rx="3" fill="#e8e8e8" stroke="#999"/>
        <circle cx="${x0 + 57}" cy="${top + 45}" r="7" fill="#f7f7f7" stroke="#aaa"/>
        <text x="${x0 + 57}" y="${top + 68}" text-anchor="middle" class="pico-dim">BOOTSEL</text>
        <!-- the LED (on the CYW43439's GPIO0 on the Pico 2 W, GP25 on the Pico 2) -->
        <rect x="${x0 + 42}" y="${top + 98}" width="12" height="7" rx="1.5" fill="#d9e6dc" stroke="#9fb3a5"/>
        <circle id="picoLedGlow" cx="${x0 + 48}" cy="${top + 101.5}" r="11" fill="#4cff6a" opacity="0"/>
        <text x="${x0 + 48}" y="${top + 118}" text-anchor="middle" class="pico-dim">LED</text>
        <!-- the RP2350 -->
        <rect x="${x0 + 120}" y="${top + 52}" width="66" height="66" rx="3" fill="#202124" stroke="#444"/>
        <text x="${x0 + 153}" y="${top + 82}" text-anchor="middle" class="pico-dim" style="font-weight:700">RP2350</text>
        <text x="${x0 + 153}" y="${top + 96}" text-anchor="middle" class="pico-dim">A2</text>
        <!-- flash -->
        <rect x="${x0 + 206}" y="${top + 64}" width="30" height="40" rx="2" fill="#2b2b2b" stroke="#444"/>
        ${wifi ? `<!-- the CYW43439 (Wi-Fi), in its can, and its antenna -->
        <rect x="${x0 + 262}" y="${top + 42}" width="92" height="86" rx="4" fill="#cfd3d8" stroke="#8d939a"/>
        <text x="${x0 + 308}" y="${top + 82}" text-anchor="middle" style="font:700 10px system-ui;fill:#3b4046">CYW43439</text>
        <text x="${x0 + 308}" y="${top + 96}" text-anchor="middle" style="font:9px system-ui;fill:#4a5057">Wi-Fi</text>
        <path d="M ${x0 + 372} ${top + 48} h 40 v 12 h -34 v 12 h 34 v 12 h -34 v 12 h 34 v 12 h -40 z" fill="none" stroke="#c9a94d" stroke-width="3"/>
        <text x="${x0 + 392}" y="${top + 132}" text-anchor="middle" class="pico-dim">antenna</text>` : ''}
        <text x="${x0 + 153}" y="${top + 142}" text-anchor="middle" class="pico-silk">${name}</text>
        ${padsSvg}
      </svg>
      <div class="muted" style="font-size:12px">hover a pin for its name and use · orange: high · the green LED is board.LED</div></div>`));
    controls.append(html(`<span class="muted">Power</span>
      <div class="row" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <label><input type="radio" name="picoPower" value="usb" checked> USB</label>
        <label><input type="radio" name="picoPower" value="battery"> battery on VSYS</label>
        <input type="range" id="picoBattery" min="270" max="550" value="370" aria-label="Battery volts" disabled><span id="picoBatteryVal"></span>
      </div>`));
    const $ = (id) => document.getElementById(id);
    const setPower = () => {
        const usb = document.querySelector('input[name="picoPower"]:checked').value === 'usb';
        const volts = Number($('picoBattery').value) / 100;
        $('picoBattery').disabled = usb;
        $('picoBatteryVal').textContent = usb ? 'VSYS 4.75 V, VBUS_SENSE high' : `VSYS ${volts.toFixed(2)} V, VBUS_SENSE low`;
        dev.power.set(usb, volts);
    };
    document.querySelectorAll('input[name="picoPower"]').forEach((r) => { r.onchange = setPower; });
    $('picoBattery').oninput = setPower;
    setPower();
    const padEls = [...document.querySelectorAll('#picoView .pico-pad')];
    return {
        help: wifi
            ? 'The Pico 2 W from above: its pins turn orange while high; the green LED is board.LED (on the CYW43439). Power: USB, or a battery on VSYS (VBUS_SENSE and VOLTAGE_MONITOR follow). Wi-Fi goes through the network bridge (the Network card).'
            : 'The Pico 2 from above: its pins turn orange while high; the green LED is board.LED (GP25). Power: USB, or a battery on VSYS (VBUS_SENSE and VOLTAGE_MONITOR follow).',
        update() {
            $('picoLedGlow').setAttribute('opacity', dev.led.on ? '0.75' : '0');
            // A pin's level: orange while it's high (the same in the worker, whose bus the page
            // sees as a mirror of pin levels).
            padEls.forEach((el, i) => {
                const g = pads[i].gpio;
                if (g === null || g === undefined) return;
                el.classList.toggle('high', board.bus.readPin(g) === 1);
            });
        },
    };
}

export { PINS };
