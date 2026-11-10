// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/feather-board-view.mjs — the Feather RP2040 RFM95 / RFM69 seen from
// above: an original drawing (not to scale, not Adafruit's artwork) of the
// Feather form factor, 2.0" x 0.9", with its parts where Adafruit's pinout
// guide places them: USB-C and the battery connector at one end, the RP2040
// in the middle, the radio module at the other end with the ANT pad, the
// status NeoPixel above the D24/D25 labels, the red LED (D13), the charge
// LED by the USB connector, BOOT and RESET, STEMMA QT, and the two headers
// (16 and 12 pins) with their silkscreen labels.
//
// Live: the NeoPixel's colour, the red LED, BOOT (hold it: board.BUTTON),
// and the radio module, which glows while it transmits (orange) or listens
// (green).  Each part and pad has a tooltip naming its board pin.

const SVG = 'http://www.w3.org/2000/svg';
function el(tag, attrs, parent, text) {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.append(e);
    return e;
}
const tip = (e, text) => { el('title', {}, e, text); return e; };

// The headers, from the USB end: the 16-pin side, and the 12-pin side
// aligned with the 16-pin side's last 12.  [silkscreen label, tooltip]
const LONG = [['RST', 'RST: reset (tie to GND)'], ['3V', '3.3 V'], ['3V', '3.3 V'], ['GND', 'GND'],
    ['A0', 'A0 · GPIO26'], ['A1', 'A1 · GPIO27'], ['A2', 'A2 · GPIO28'], ['A3', 'A3 · GPIO29'], ['24', 'D24 · GPIO24'], ['25', 'D25 · GPIO25'],
    ['SCK', 'SCK · GPIO14 (shared with the radio)'], ['MO', 'MOSI · GPIO15 (shared with the radio)'], ['MI', 'MISO · GPIO8 (shared with the radio)'],
    ['RX', 'RX · D0 · GPIO1'], ['TX', 'TX · D1 · GPIO0'], ['', '']];
const SHORT = [['BAT', 'BAT: the battery\'s voltage'], ['EN', 'EN: the 3.3 V regulator\'s enable'], ['USB', 'USB: 5 V from USB'],
    ['13', 'D13 · GPIO13 (the red LED)'], ['12', 'D12 · GPIO12'], ['11', 'D11 · GPIO11'], ['10', 'D10 · GPIO10'], ['9', 'D9 · GPIO9'],
    ['6', 'D6 · GPIO6'], ['5', 'D5 · GPIO5'], ['SCL', 'SCL · GPIO3'], ['SDA', 'SDA · GPIO2']];

/**
 * @param {HTMLElement} container
 * @param {object} o  { radio: 'rfm95' | 'rfm69', onBoot(down) }
 * @returns {{ update({pixel, led, boot, radio}) }}
 */
export function createFeatherBoardView(container, { radio = 'rfm95', onBoot = () => {} } = {}) {
    container.innerHTML = '';
    const S = 10;                                   // units per mm
    const bx = 26, by = 40, bw = 50.8 * S, bh = 22.86 * S;
    const W = bx * 2 + bw, H = by * 2 + bh;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'fw-board', role: 'img',
        'aria-label': `Feather RP2040 ${radio === 'rfm69' ? 'RFM69' : 'RFM95'}, from above` }, container);
    const g = el('g', {}, svg);

    // The board: a black PCB with rounded corners and four mounting holes.
    el('rect', { x: bx, y: by, width: bw, height: bh, rx: 2.5 * S, class: 'fw-pcb' }, g);
    for (const [hx, hy] of [[2.5, 2.5], [48.3, 2.5], [2.5, 20.36], [48.3, 20.36]]) {
        el('circle', { cx: bx + hx * S, cy: by + hy * S, r: 1.25 * S, class: 'fw-hole' }, g);
    }

    // USB-C and the battery connector at the USB end (left).
    tip(el('rect', { x: bx - 1.2 * S, y: by + 7.4 * S, width: 7.4 * S, height: 9 * S, rx: 1.4 * S, class: 'fw-metal' }, g), 'USB-C: power and data');
    tip(el('rect', { x: bx + 7.5 * S, y: by + 15.6 * S, width: 6.2 * S, height: 4.6 * S, rx: 0.4 * S, class: 'fw-jst' }, g), 'JST PH: a LiPoly battery (charged over USB)');
    const chg = tip(el('rect', { x: bx + 2 * S, y: by + 17.2 * S, width: 1.6 * S, height: 1 * S, class: 'fw-chg' }, g), 'CHG: the battery charge LED');
    el('text', { x: bx + 4.2 * S, y: by + 18.2 * S, class: 'fw-silk' }, g, 'CHG');

    // BOOT and RESET (BOOT is board.BUTTON).
    const button = (x, y, label, title) => {
        const b = el('g', { class: 'fw-button' }, g);
        el('rect', { x, y, width: 4.6 * S, height: 3.6 * S, rx: 0.5 * S, class: 'fw-btn-body' }, b);
        el('circle', { cx: x + 2.3 * S, cy: y + 1.8 * S, r: 1.1 * S, class: 'fw-btn-cap' }, b);
        el('text', { x: x + 2.3 * S, y: y + 5.2 * S, 'text-anchor': 'middle', class: 'fw-silk' }, b, label);
        return tip(b, title);
    };
    const boot = button(bx + 8.6 * S, by + 3.6 * S, 'BOOT', 'BOOT: board.BUTTON (D7, GPIO7). Hold it, or the B key.');
    boot.id = 'boot';
    boot.style.cursor = 'pointer';
    boot.addEventListener('pointerdown', (e) => { e.preventDefault(); onBoot(true); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) boot.addEventListener(ev, () => onBoot(false));
    button(bx + 8.6 * S, by + 9.6 * S, 'RESET', 'RESET: restarts the board (the page\'s Reset button)');

    // The red LED (D13) and the status NeoPixel (above the D24/D25 labels).
    const led = tip(el('rect', { x: bx + 4.4 * S, y: by + 4.4 * S, width: 1.8 * S, height: 1.1 * S, class: 'fw-led', id: 'led' }, g), 'LED · D13 · GPIO13');
    el('text', { x: bx + 5.3 * S, y: by + 3.8 * S, 'text-anchor': 'middle', class: 'fw-silk' }, g, '13');
    const pixel = tip(el('rect', { x: bx + 21.2 * S, y: by + 2.9 * S, width: 2.6 * S, height: 2.6 * S, rx: 0.3 * S, class: 'fw-pixel', id: 'neopixel' }, g), 'NEOPIXEL · GPIO4');

    // The RP2040.
    const chip = tip(el('g', {}, g), 'RP2040: the microcontroller (dual Cortex-M0+), with 8 MB of QSPI flash');
    el('rect', { x: bx + 16.6 * S, y: by + 7.4 * S, width: 7 * S, height: 7 * S, rx: 0.3 * S, class: 'fw-chip' }, chip);
    el('text', { x: bx + 20.1 * S, y: by + 11.3 * S, 'text-anchor': 'middle', class: 'fw-chiptext' }, chip, 'RP2040');
    el('rect', { x: bx + 25.4 * S, y: by + 9.4 * S, width: 3.4 * S, height: 3 * S, rx: 0.2 * S, class: 'fw-chip' }, chip);

    // The radio module (a metal can) and the antenna pad at the far end.
    const glow = el('rect', { x: bx + 31 * S - 6, y: by + 4.4 * S - 6, width: 16 * S + 12, height: 14 * S + 12, rx: 1.4 * S, class: 'fw-glow' }, g);
    const rfm = tip(el('g', {}, g), radio === 'rfm69' ? 'RFM69HCW: an SX1231 packet radio (FSK), on SPI1 with RFM_CS, RFM_RST and RFM_IO0'
        : 'RFM95W: an SX1276 LoRa radio, on SPI1 with RFM_CS, RFM_RST and RFM_IO0');
    el('rect', { x: bx + 31 * S, y: by + 4.4 * S, width: 16 * S, height: 14 * S, rx: 0.8 * S, class: 'fw-can' }, rfm);
    el('text', { x: bx + 39 * S, y: by + 10.6 * S, 'text-anchor': 'middle', class: 'fw-cantext' }, rfm, radio === 'rfm69' ? 'RFM69HCW' : 'RFM95W');
    const canSub = el('text', { x: bx + 39 * S, y: by + 13.6 * S, 'text-anchor': 'middle', class: 'fw-cansub' }, rfm, radio === 'rfm69' ? 'packet radio' : 'LoRa');
    tip(el('circle', { cx: bx + 49 * S, cy: by + 11.4 * S, r: 1 * S, class: 'fw-pad' }, g), 'ANT: solder a wire antenna here');
    el('text', { x: bx + 49 * S, y: by + 8.9 * S, 'text-anchor': 'middle', class: 'fw-silk' }, g, 'ANT');
    tip(el('rect', { x: bx + 47.2 * S, y: by + 13.6 * S, width: 3 * S, height: 5.4 * S, rx: 0.3 * S, class: 'fw-jst' }, g), 'STEMMA QT: I2C (SDA · GPIO2, SCL · GPIO3), board.STEMMA_I2C()');

    // The headers and their labels.
    const pitch = 2.54 * S, x0 = bx + 6.35 * S;
    LONG.forEach(([label, t], i) => {
        const cx = x0 + i * pitch, cy = by + 1.27 * S;
        tip(el('circle', { cx, cy, r: 0.85 * S, class: 'fw-pad' }, g), t || 'not connected');
        if (label) el('text', { x: cx, y: by - 6, 'text-anchor': 'middle', class: 'fw-pin' }, svg, label);
    });
    SHORT.forEach(([label, t], i) => {
        const cx = x0 + (i + 4) * pitch, cy = by + bh - 1.27 * S;
        tip(el('circle', { cx, cy, r: 0.85 * S, class: 'fw-pad' }, g), t);
        el('text', { x: cx, y: by + bh + 16, 'text-anchor': 'middle', class: 'fw-pin' }, svg, label);
    });
    el('text', { x: bx + 21.8 * S, y: by + 17.4 * S, 'text-anchor': 'middle', class: 'fw-name' }, g,
        `Feather RP2040 ${radio === 'rfm69' ? 'RFM69' : 'RFM95'}`);

    return {
        /** pixel [r, g, b] (as shown), led on, boot held, radio its status() */
        update({ pixel: rgb, led: on, boot: held, radio: st }) {
            const [r, gg, b] = rgb || [0, 0, 0];
            pixel.style.fill = r || gg || b ? `rgb(${r},${gg},${b})` : '';
            pixel.classList.toggle('lit', Boolean(r || gg || b));
            led.classList.toggle('on', Boolean(on));
            boot.classList.toggle('held', Boolean(held));
            const mode = st?.mode || '';
            glow.setAttribute('class', `fw-glow${/transmit/.test(mode) ? ' tx' : /listen/.test(mode) ? ' rx' : ''}`);
            if (st) canSub.textContent = `${st.bitrate ? 'packet radio' : 'LoRa'} · ${st.frequencyMHz} MHz`;
            chg.classList.toggle('on', false);
        },
    };
}
