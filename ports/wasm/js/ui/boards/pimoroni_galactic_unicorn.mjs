// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/pimoroni_galactic_unicorn.mjs — the Galactic Unicorn's part of
// board.html: the 53x11 LED matrix (drawn from the bitstream the program's
// state machine loops), its nine buttons (click and hold, or keys), and the
// light sensor.

import { ROOM_LIGHT } from '../../boards/pimoroni_galactic_unicorn.mjs';

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };
const BUTTONS = [['A', 'A', 'a'], ['B', 'B', 'b'], ['C', 'C', 'c'], ['D', 'D', 'd'], ['SLEEP', 'Sleep', 's'],
    ['VOLUME_UP', 'Vol +', ']'], ['VOLUME_DOWN', 'Vol −', '['], ['LUX_UP', 'Lux +', '='], ['LUX_DOWN', 'Lux −', '-']];

export function mount({ dev, boardArea, controls }) {
    const WIDTH = dev.matrix.width, HEIGHT = dev.matrix.height;
    const PITCH = WIDTH > 40 ? 14 : WIDTH > 20 ? 14 : 22;
    boardArea.append(html(`
      <div id="boardWrap"><div style="display:inline-block;padding:16px 18px;background:#111;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,.3)">
        <canvas id="unicorn" width="${WIDTH * PITCH}" height="${HEIGHT * PITCH}" style="width:${WIDTH * PITCH}px;max-width:100%;display:block;background:#080808;border-radius:4px"></canvas>
        <div id="unicornButtons" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px"></div>
      </div></div>`));
    controls.append(html(`
      <span class="muted">Light</span>
      <div class="row"><input type="range" id="light" min="0" max="100" step="0.5"><span id="lightVal"></span></div>`));
    const $ = (id) => document.getElementById(id);
    for (const [key, label, hotkey] of BUTTONS) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'unicorn-button'; b.dataset.key = key; b.textContent = label;
        b.title = `${label} (hold, or the ${hotkey} key)`;
        b.onpointerdown = () => dev.buttons[key].press();
        b.onpointerup = b.onpointerleave = () => dev.buttons[key].release();
        $('unicornButtons').appendChild(b);
    }
    // The slider on a log scale of the sensor's reading, 1 to 65535: a real Unicorn reads about 420
    // in a lit room (the middle of the slider), a few hundred covered, and fills the scale only
    // under a light close by (js/boards/pimoroni_galactic_unicorn.mjs: ROOM_LIGHT).
    const FULL = 65535, LOG_FULL = Math.log(FULL);
    const words = (n) => (n < 300 ? 'dim' : n < 1000 ? 'a room' : n < 10000 ? 'bright' : 'a light close by');
    const showLight = () => {
        const reading = Math.round(Math.exp($('light').value / 100 * LOG_FULL));
        dev.light.setBrightness(reading / FULL);
        $('lightVal').textContent = `${reading} (${words(reading)})`;
    };
    const start = Number.isFinite(dev.light.brightness) ? dev.light.brightness : ROOM_LIGHT;   // (the worker mode's twin may not say)
    $('light').value = String(Math.round(Math.log(Math.max(1, start * FULL)) / LOG_FULL * 200) / 2);
    $('light').oninput = showLight; showLight();

    const ctx = $('unicorn').getContext('2d');
    const draw = () => {
        const light = dev.matrix.update();
        ctx.fillStyle = '#080808';
        ctx.fillRect(0, 0, WIDTH * PITCH, HEIGHT * PITCH);
        for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
            const k = (y * WIDTH + x) * 3;
            const [r, g, b] = [light[k], light[k + 1], light[k + 2]].map((v) => Math.round(Math.pow(v, 1 / 2.2) * 255));
            ctx.fillStyle = r || g || b ? `rgb(${r},${g},${b})` : '#1c1c1c';
            ctx.beginPath();
            ctx.arc(x * PITCH + PITCH / 2, y * PITCH + PITCH / 2, PITCH * 0.38, 0, Math.PI * 2);
            ctx.fill();
        }
    };
    return {
        update() {
            draw();
            for (const b of document.querySelectorAll('.unicorn-button')) b.classList.toggle('on', dev.buttons[b.dataset.key].pressed);
        },
        key(e, down) {
            const hit = BUTTONS.find((b) => b[2] === e.key.toLowerCase());
            if (!hit) return false;
            dev.buttons[hit[0]][down ? 'press' : 'release']();
            return true;
        },
        state: () => ({ lit: (() => { const l = dev.matrix.update(); let n = 0; for (let i = 0; i < l.length; i += 3) if (l[i] || l[i + 1] || l[i + 2]) n++; return n; })() }),
        api: { led: (x, y) => dev.matrix.rgb(x, y), press: (k) => dev.buttons[k].press(), release: (k) => dev.buttons[k].release() },
        help: 'Buttons: click and hold them, or the keys A–D, S (sleep), [ ] (volume), - = (brightness). The matrix is drawn from the bitstream the galactic_unicorn library streams through rp2pio, as its PIO would.',
    };
}
