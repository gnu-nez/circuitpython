// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/magtag-board-view.mjs — the MagTag seen from above, and its wiring.
//
// Overhead view: Adafruit's own artwork of the board (Fritzing library,
// CC BY-SA 3.0, boards/adafruit_magtag_2.9_grayscale/art/) with live parts on
// top, in the artwork's coordinates: the e-paper image, the four NeoPixels
// (#0 is on the right), buttons A-D (clickable), the light sensor, and labels
// naming the pin behind each part and connector.
//
// Wiring view: the ESP32-S2 in the middle with a line to every part on the
// board, each labelled with its GPIO and coloured by its live level.
//
// Positions were measured on the artwork (viewBox 0 0 230.9162 157.0953).

import { PINS } from '../boards/adafruit_magtag_2.9_grayscale.mjs';

const NS = 'http://www.w3.org/2000/svg';
const ART_W = 230.9162, ART_H = 157.0953;
const MARGIN_TOP = 16, MARGIN_BOTTOM = 38;     // room for labels around the board

// Parts on the front, in artwork units.
const LAYOUT = {
    display: { x: 26.9, y: 33.05, w: 197.7, h: 85.5 },        // 296x128 at the artwork's aspect
    neopixels: [[185.7, 11.2], [140.1, 11.2], [92.0, 11.2], [47.1, 11.2]],   // #0..#3
    buttons: { A: [45.6, 139.1], B: [93.9, 139.1], C: [140.5, 139.1], D: [187.6, 139.1] },
    light: [116.6, 6.9],
    connectors: {   // bottom edge, from the part's connector pins; left edge: battery
        A1: { pins: [['GND', 63.9], ['3V', 71.0], ['A1', 78.1]], y: 154.3 },
        STEMMA_QT: { pins: [['SCL', 108.9], ['SDA', 113.4], ['3V', 118.0], ['GND', 122.5]], y: 153.7 },
        D10: { pins: [['D10', 156.9], ['GND', 163.9], ['3V', 171.0]], y: 154.2 },
    },
    battery: { pins: [['VBAT', 112.8], ['GND', 121.3]], x: 2.3 },
};
const BUTTON_PIN_NAMES = { A: 'D15', B: 'D14', C: 'D12', D: 'D11' };

function el(name, attrs = {}, parent = null, text = null) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
}

/**
 * Build the overhead view inside `container`.
 * @returns {{ panelCanvas, update(), setShowPins(on), onButton(fn) }}
 */
export function createMagTagBoardView(container, { artUrl, devices }) {
    container.classList.add('mt-view');
    container.innerHTML = '';
    const totalH = ART_H + MARGIN_TOP + MARGIN_BOTTOM;
    container.style.aspectRatio = `${ART_W} / ${totalH}`;

    const img = document.createElement('img');
    img.src = artUrl;
    img.alt = 'Adafruit MagTag, front';
    img.className = 'mt-art';
    img.style.top = `${(MARGIN_TOP / totalH) * 100}%`;
    img.style.height = `${(ART_H / totalH) * 100}%`;
    container.appendChild(img);

    const canvas = document.createElement('canvas');
    canvas.id = 'panel';
    canvas.width = 296;
    canvas.height = 128;
    canvas.className = 'mt-panel';
    const d = LAYOUT.display;
    Object.assign(canvas.style, {
        left: `${(d.x / ART_W) * 100}%`, width: `${(d.w / ART_W) * 100}%`,
        top: `${((d.y + MARGIN_TOP) / totalH) * 100}%`, height: `${(d.h / totalH) * 100}%`,
    });
    container.appendChild(canvas);

    const svg = el('svg', { viewBox: `0 ${-MARGIN_TOP} ${ART_W} ${totalH}`, class: 'mt-overlay' }, container);

    // NeoPixels: a glow and a light cone onto the display.
    const pixelEls = LAYOUT.neopixels.map(([x, y], i) => {
        const g = el('g', { class: 'mt-pixel' }, svg);
        const cone = el('polygon', { points: `${x - 6},${y + 2} ${x + 6},${y + 2} ${x + 24},${y + 16} ${x - 24},${y + 16}`, opacity: 0 }, g);
        const dot = el('circle', { cx: x, cy: y - 1, r: 4.2, opacity: 0 }, g);
        el('title', {}, g, `NeoPixel #${i}`);
        return { cone, dot };
    });

    // Buttons: pressed state, and clickable.
    let buttonHandler = null;
    const buttonEls = {};
    for (const [letter, [x, y]] of Object.entries(LAYOUT.buttons)) {
        const g = el('g', { class: 'mt-button', 'data-key': letter }, svg);
        const cap = el('rect', { x: x - 7.6, y: y - 4.6, width: 15.2, height: 9.2, rx: 1.6 }, g);
        el('title', {}, g, `Button ${letter} (${BUTTON_PIN_NAMES[letter]}): click, or hold the ${letter} key`);
        g.addEventListener('pointerdown', (e) => { e.preventDefault(); buttonHandler?.(letter, true); });
        for (const ev of ['pointerup', 'pointerleave']) g.addEventListener(ev, () => buttonHandler?.(letter, false, true));
        buttonEls[letter] = cap;
    }

    // Light sensor: a ring that brightens with the light level.
    const lightRing = el('circle', { cx: LAYOUT.light[0], cy: LAYOUT.light[1] + 0.6, r: 5.5, class: 'mt-light' }, svg);

    // Pin labels (toggled).
    const labels = el('g', { class: 'mt-labels' }, svg);
    const label = (x, y, text, anchor = 'middle', cls = '') =>
        el('text', { x, y, 'text-anchor': anchor, class: `mt-label ${cls}` }, labels, text);
    label(116.4, -8.5, 'NeoPixels #3 … #0 · NEOPIXEL GPIO1 · power NEOPIXEL_POWER GPIO21 (low = on)');
    label(116.6, -2.5, 'LIGHT · A3 · GPIO3 (powered with the NeoPixels)', 'middle', 'mt-dim');
    // Buttons: labelled just below the board's edge (the artwork has its own text by them).
    for (const [letter, [x]] of Object.entries(LAYOUT.buttons)) {
        label(x, 160.6, `${letter} · ${BUTTON_PIN_NAMES[letter]} · GPIO${PINS.buttons[letter]}`);
    }
    const conn = LAYOUT.connectors;
    label(71.0, 167.5, 'A1 · GPIO18');
    label(115.7, 167.5, 'STEMMA QT (I2C): SCL GPIO34 · SDA GPIO33');
    label(164.0, 167.5, 'D10 · GPIO10');
    label(115.7, 173.5, 'board.I2C() also reaches the LIS3DH inside (0x19, INT1 → GPIO9)', 'middle', 'mt-dim');
    label(1, 179.5, 'BAT (left edge) · VOLTAGE_MONITOR GPIO4, through ÷2', 'start', 'mt-dim');
    for (const [name, y] of LAYOUT.battery.pins) {
        el('circle', { cx: LAYOUT.battery.x, cy: y, r: 2.1, class: 'mt-pin' }, labels);
        el('text', { x: LAYOUT.battery.x + 3.4, y: y + 0.8, 'text-anchor': 'start', class: 'mt-pinname' }, labels, name);
    }
    for (const group of Object.values(conn)) {
        for (const [name, x] of group.pins) {
            el('circle', { cx: x, cy: group.y, r: 2.1, class: 'mt-pin' }, labels);
            el('text', { x, y: group.y - 3.4, 'text-anchor': 'middle', class: 'mt-pinname' }, labels, name);
        }
    }

    const view = {
        panelCanvas: canvas,
        onButton(fn) { buttonHandler = fn; },
        setShowPins(on) { labels.style.display = on ? '' : 'none'; },
        update() {
            const shown = devices.pixels.shown();
            shown.forEach(([r, g, b], i) => {
                const lit = r || g || b;
                const peak = Math.max(r, g, b, 1);
                const color = `rgb(${Math.round((r / peak) * 255)},${Math.round((g / peak) * 255)},${Math.round((b / peak) * 255)})`;
                const o = lit ? Math.min(1, 0.35 + peak / 255) : 0;
                pixelEls[i].dot.setAttribute('fill', color);
                pixelEls[i].dot.setAttribute('opacity', o);
                pixelEls[i].cone.setAttribute('fill', color);
                pixelEls[i].cone.setAttribute('opacity', lit ? o * 0.35 : 0);
            });
            for (const [letter, cap] of Object.entries(buttonEls)) {
                cap.classList.toggle('down', devices.buttons[letter].pressed);
            }
            const b = devices.light.brightness ?? 0.5;
            lightRing.setAttribute('opacity', 0.15 + b * 0.7);
        },
    };
    return view;
}

/**
 * The wiring: ESP32-S2 in the middle, a line per connection, live levels.
 * @returns {{ update() }}
 */
export function createMagTagWiringView(container, { bus, devices }) {
    container.innerHTML = '';
    const W = 720, H = 470;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mt-wiring', role: 'img', 'aria-label': 'MagTag wiring' }, container);
    const chip = { x: 300, y: 36, w: 120, h: 400 };
    el('rect', { x: chip.x, y: chip.y, width: chip.w, height: chip.h, rx: 10, class: 'wr-chip' }, svg);
    el('text', { x: chip.x + chip.w / 2, y: chip.y + chip.h / 2 - 6, 'text-anchor': 'middle', class: 'wr-chipname' }, svg, 'ESP32-S2');
    el('text', { x: chip.x + chip.w / 2, y: chip.y + chip.h / 2 + 16, 'text-anchor': 'middle', class: 'wr-dim' }, svg, 'CircuitPython');

    // [side, part, [[signal, gpio, kind]...]]; kind: 'out' MCU output, 'in' input, 'an' analog, 'bus'
    const P = PINS;
    const groups = [
        ['left', 'E-paper (SSD1680)', [['SCK', P.panel.sck, 'bus'], ['MOSI', P.panel.mosi, 'bus'], ['CS', P.panel.cs, 'out'],
            ['D/C', P.panel.dc, 'out'], ['RESET', P.panel.reset, 'out'], ['BUSY', P.panel.busy, 'in']]],
        ['left', 'Buttons', [['A · D15', P.buttons.A, 'in'], ['B · D14', P.buttons.B, 'in'], ['C · D12', P.buttons.C, 'in'], ['D · D11', P.buttons.D, 'in']]],
        ['left', 'Sensors', [['LIGHT · A3', P.light, 'an'], ['VOLTAGE_MONITOR', P.battery, 'an']]],
        ['right', 'LIS3DH (I2C 0x19)', [['SDA', 33, 'bus'], ['SCL', 34, 'bus'], ['INT1', P.accelInt1, 'in']]],
        ['right', 'NeoPixels ×4', [['NEOPIXEL', P.neopixel, 'bus'], ['NEOPIXEL_POWER', P.neopixelPower, 'out']]],
        ['right', 'Red LED', [['LED · D13', P.led, 'out']]],
        ['right', 'Speaker', [['SPEAKER · A0', 17, 'out'], ['SPEAKER_ENABLE', 16, 'out']]],
        ['right', 'STEMMA ports', [['D10', 10, 'out'], ['A1', 18, 'an'], ['QT: SDA/SCL', 33, 'bus']]],
    ];
    const rows = [];
    const sideY = { left: 52, right: 52 };
    for (const [side, part, signals] of groups) {
        const x0 = side === 'left' ? 20 : W - 20;
        let y = sideY[side];
        el('text', { x: x0, y, 'text-anchor': side === 'left' ? 'start' : 'end', class: 'wr-part' }, svg, part);
        y += 16;
        for (const [signal, gpio, kind] of signals) {
            const xa = side === 'left' ? 140 : W - 140, xb = side === 'left' ? chip.x : chip.x + chip.w;
            const line = el('line', { x1: xa, y1: y - 4, x2: xb, y2: y - 4, class: 'wr-line' }, svg);
            el('text', { x: x0 + (side === 'left' ? 12 : -12), y, 'text-anchor': side === 'left' ? 'start' : 'end', class: 'wr-signal' }, svg, signal);
            const pinText = el('text', { x: xb + (side === 'left' ? -6 : 6), y: y - 7, 'text-anchor': side === 'left' ? 'end' : 'start', class: 'wr-gpio' }, svg, `GPIO${gpio}`);
            const state = el('text', { x: xa + (side === 'left' ? 4 : -4), y: y - 7, 'text-anchor': side === 'left' ? 'start' : 'end', class: 'wr-state' }, svg, '');
            rows.push({ gpio, kind, line, state, pinText, part });
            y += 17;
        }
        sideY[side] = y + 8;
    }
    let lastActivity = { ...bus.activity };
    return {
        update() {
            const a = bus.activity;
            const i2c = a.i2c !== lastActivity.i2c, spi = a.spi !== lastActivity.spi, px = a.pixels !== lastActivity.pixels;
            lastActivity = { ...a };
            for (const r of rows) {
                let text = '', cls = 'wr-line';
                if (r.kind === 'an') {
                    const v = r.gpio === P.battery ? devices.battery.volts : r.gpio === P.light ? devices.light.volts : null;
                    text = v === null ? '' : `${v.toFixed(2)} V`;
                    cls += ' wr-analog';
                } else if (r.kind === 'bus') {
                    const active = (r.part.startsWith('E-paper') && spi) || (r.part.startsWith('NeoPixels') && px)
                        || ((r.part.startsWith('LIS3DH') || r.part.startsWith('STEMMA')) && i2c && r.gpio !== 10);
                    text = active ? 'activity' : '';
                    cls += active ? ' wr-active' : '';
                } else {
                    const level = bus.readPin(r.gpio);
                    text = level ? 'high' : 'low';
                    cls += level ? ' wr-high' : ' wr-low';
                }
                r.line.setAttribute('class', cls);
                r.state.textContent = text;
            }
        },
    };
}
