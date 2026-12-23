// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/cpx-board-view.mjs — the Circuit Playground Express drawn from
// Adafruit's Fritzing artwork (boards/circuitplayground_express/art, CC BY-SA
// 3.0), with live parts on top in the artwork's coordinates: the NeoPixels'
// colors, the red LED, buttons A/B (click and hold), the slide switch (click),
// the touch pads (hold), and pin labels.

const NS = 'http://www.w3.org/2000/svg';
const VIEWBOX = '0 0 144.07469 143.38344';
const el = (name, attrs, parent, text) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
};

// Positions measured on the artwork (viewBox units).  NeoPixels #0-#9 go
// counterclockwise from the top left, as on the board.
const PIXELS = [[49.2, 28.7], [31.0, 46.7], [24.7, 70.8], [30.5, 95.8], [48.8, 113.8],
    [95.8, 113.8], [113.7, 95.8], [120.3, 70.8], [113.8, 46.7], [95.8, 28.7]];
const LED_D13 = [89.7, 8.3];
const BUTTONS = { A: [43.7, 65.5], B: [99.7, 65.5] };
const SWITCH = { x: 61.7, y: 89.8, w: 20, h: 9 };
// The part's connector positions (svgprobe), with their board names.
export const PADS = {
    A0: [123.64, 114.86], A1: [134.46, 94.66], A2: [134.46, 47.93], A3: [123.64, 27.72],
    A4: [20.44, 27.9], A5: [9.62, 47.93], A6: [9.8, 95.38], A7: [21.16, 115.58],
};
const PAD_LABELS_CPX = {
    A0: 'A0 · SPEAKER · PA02', A1: 'A1 · D6 · PA05', A2: 'A2 · D9 · PA06', A3: 'A3 · D10 · PA07',
    A4: 'A4 · SCL · D3 · PB03', A5: 'A5 · SDA · D2 · PB02', A6: 'A6 · RX · D0 · PB09', A7: 'A7 · TX · D1 · PB08',
};
const PARTS_LABELS_CPX = [
    [[50.0, 46.5], 'LIGHT · A8 · PA11'], [[94.2, 44.2], 'TEMPERATURE · A9 · PA09'], [[100.8, 98.3], 'MICROPHONE · PA10/PA08'],
    [[59.2, 69.2], 'IR_TX · PA23'], [[85.0, 69.2], 'IR_RX · PA12'], [[49.2, 88.3], 'SPEAKER · A0'],
];

/** view: another Circuit Playground's names on the same pads (the Bluefruit's):
 *  { padLabels, partLabels, touchKeys: { A7: 'TX' }, alt }. */
export function createCpxBoardView(container, { artUrl, devices, view = {} }) {
    const PAD_LABELS = { ...PAD_LABELS_CPX, ...(view.padLabels || {}) };
    const PARTS_LABELS = view.partLabels || PARTS_LABELS_CPX;
    const touchKey = (name) => (view.touchKeys || {})[name] || name;
    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;width:520px;max-width:100%;margin:0 auto;aspect-ratio:144.07/143.38';
    const img = document.createElement('img');
    img.src = artUrl;
    img.alt = view.alt || 'Adafruit Circuit Playground Express';
    img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    wrap.appendChild(img);
    const svg = el('svg', { viewBox: VIEWBOX, style: 'position:absolute;inset:0;width:100%;height:100%;overflow:visible' }, wrap);
    container.appendChild(wrap);
    const defs = el('defs', {}, svg);
    const glow = el('filter', { id: 'cpx-glow', x: '-100%', y: '-100%', width: '300%', height: '300%' }, defs);
    el('feGaussianBlur', { stdDeviation: '2.2' }, glow);

    const pixels = PIXELS.map(([x, y], i) => {
        const g = el('g', { class: 'cpx-pixel', 'data-pixel': i }, svg);
        const halo = el('circle', { cx: x, cy: y, r: 7, fill: 'none', filter: 'url(#cpx-glow)', opacity: 0 }, g);
        const core = el('circle', { cx: x, cy: y, r: 3.2, fill: 'none', opacity: 0 }, g);
        el('title', {}, g, `NeoPixel #${i} (NEOPIXEL · PB23)`);
        return { halo, core };
    });
    const led = el('circle', { cx: LED_D13[0], cy: LED_D13[1], r: 3.5, fill: '#ff2a1a', filter: 'url(#cpx-glow)', opacity: 0 }, svg);

    const buttonHandlers = [];
    const buttons = {};
    for (const [k, [x, y]] of Object.entries(BUTTONS)) {
        const g = el('g', { class: 'cpx-button', 'data-key': k, cursor: 'pointer' }, svg);
        buttons[k] = el('circle', { cx: x, cy: y, r: 8, fill: 'rgba(255,255,255,0)', stroke: 'none' }, g);
        el('title', {}, g, `Button ${k} (BUTTON_${k} · D${k === 'A' ? 4 : 5} · ${k === 'A' ? 'PA28' : 'PA14'}): hold to press`);
        g.addEventListener('pointerdown', () => buttonHandlers.forEach((f) => f(k, true)));
        for (const ev of ['pointerup', 'pointerleave']) g.addEventListener(ev, () => buttonHandlers.forEach((f) => f(k, false)));
    }

    const switchG = el('g', { class: 'cpx-switch', cursor: 'pointer' }, svg);
    el('rect', { x: SWITCH.x, y: SWITCH.y, width: SWITCH.w, height: SWITCH.h, fill: 'rgba(0,0,0,0)' }, switchG);
    const knob = el('rect', { x: SWITCH.x + 1.5, y: SWITCH.y + 1.3, width: 7, height: 6.4, rx: 1, fill: '#2b2b2b', stroke: '#888', 'stroke-width': 0.4 }, switchG);
    el('title', {}, switchG, 'Slide switch (SLIDE_SWITCH · D7 · PA15): click to slide');
    const switchHandlers = [];
    switchG.addEventListener('click', () => switchHandlers.forEach((f) => f()));

    const pads = {};
    const labels = el('g', { class: 'cpx-labels' }, svg);
    for (const [name, [x, y]] of Object.entries(PADS)) {
        const g = el('g', { class: 'cpx-pad', 'data-pad': name, cursor: 'pointer' }, svg);
        pads[name] = el('circle', { cx: x, cy: y, r: 7, fill: 'rgba(255,214,90,0)', stroke: 'none' }, g);
        el('title', {}, g, `${PAD_LABELS[name]}${name === 'A0' ? '' : ': hold to touch'}`);
        if (name !== 'A0') {
            g.addEventListener('pointerdown', () => devices.touch[touchKey(name)]?.touch(true));
            for (const ev of ['pointerup', 'pointerleave']) g.addEventListener(ev, () => devices.touch[touchKey(name)]?.touch(false));
        }
        const left = x < 72;
        el('text', { x: x + (left ? -9 : 9), y: y + 1, 'text-anchor': left ? 'end' : 'start', 'font-size': 3.4, fill: 'currentColor', class: 'pin-label' }, labels, PAD_LABELS[name]);
    }
    for (const [[x, y], text] of PARTS_LABELS) el('text', { x, y, 'text-anchor': 'middle', 'font-size': 2.6, fill: '#ffd34d', class: 'pin-label' }, labels, text);

    // Sitting on a Crickit: the Crickit's artwork underneath, the CPX on the
    // Crickit's dashed circle (its pads over the Crickit's SDA/SCL/A0/A1 pads:
    // the CPX's corner at 43, 50 in the Crickit's 230.4 x 241.41 units).
    let base = null;
    const onCrickit = (artUrl) => {
        if (base) return;
        base = document.createElement('div');
        base.style.cssText = 'position:relative;width:560px;max-width:100%;margin:0 auto;aspect-ratio:230.4/241.41';
        const under = document.createElement('img');
        under.src = artUrl;
        under.alt = 'Adafruit Crickit for Circuit Playground Express, under the CPX';
        under.title = 'Crickit artwork: Adafruit Fritzing library (CC BY-SA 3.0)';
        under.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
        base.appendChild(under);
        container.replaceChild(base, wrap);
        wrap.style.cssText = `position:absolute;left:${(43 / 230.4) * 100}%;top:${(50 / 241.41) * 100}%;width:${(144.07 / 230.4) * 100}%;aspect-ratio:144.07/143.38;margin:0;filter:drop-shadow(0 3px 4px rgba(0,0,0,.45))`;
        base.appendChild(wrap);
    };

    return {
        onButton(f) { buttonHandlers.push(f); },
        /** Show the CPX sitting on a Crickit (artUrl: the Crickit's artwork). */
        onCrickit,
        onSwitch(f) { switchHandlers.push(f); },
        setShowPins(on) { labels.style.display = on ? '' : 'none'; },
        update() {
            devices.pixels.shown().forEach(([r, g, b], i) => {
                const lit = r || g || b, peak = Math.max(r, g, b, 1);
                const color = `rgb(${Math.round((r / peak) * 255)},${Math.round((g / peak) * 255)},${Math.round((b / peak) * 255)})`;
                const o = lit ? Math.min(1, 0.35 + peak / 255) : 0;
                pixels[i].halo.setAttribute('fill', color); pixels[i].halo.setAttribute('opacity', o);
                pixels[i].core.setAttribute('fill', color); pixels[i].core.setAttribute('opacity', lit ? 1 : 0);
            });
            led.setAttribute('opacity', devices.led.on ? 0.95 : 0);
            for (const [k, b] of Object.entries(buttons)) b.setAttribute('fill', devices.buttons[k].pressed ? 'rgba(120,190,255,0.45)' : 'rgba(255,255,255,0)');
            for (const [k, p] of Object.entries(pads)) if (devices.touch[k]) p.setAttribute('fill', devices.touch[k].touched ? 'rgba(255,214,90,0.6)' : 'rgba(255,214,90,0)');
            knob.setAttribute('x', devices.slideSwitch.position === 'left' ? SWITCH.x + 1.5 : SWITCH.x + SWITCH.w - 8.5);
        },
    };
}
