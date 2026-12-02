// Devices for the simulated MagTag's tests: the SSD1680 e-paper panel and the
// LIS3DH accelerometer on the board's real pins, plus scripted handling of the
// board (orientation changes at set times, per test).  report() describes what the glass shows, checked
// against expectations computed independently of CircuitPython.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { attachMagTag } from '../../../js/boards/adafruit_magtag_2.9_grayscale.mjs';

let panel = null;
let accel = null;
const buttons = {};
let pixels = null, led = null, light = null, battery = null, buttonsAttached = null;

// What happens to the board during each test: [ms after start, orientation].
// Actions: an orientation name, 'press:A', 'release:A', 'light:0.9' (0..1),
// 'battery:3.7' (volts).
const SLEEP = 'Pretending to deep sleep';    // what CircuitPython prints on USB power
const SCENARIOS = {
    t11_keypad: [[300, 'press:A'], [400, 'release:A'], [600, 'press:D'], [700, 'press:B'], [800, 'release:D'], [900, 'release:B']],
    t13_light_battery: [[250, 'light:0.9'], [250, 'battery:3.7']],
    t14_layout_check: [[6000, 'press:B'], [6200, 'release:B']],
    t06_lis3dh_orientations: [[300, 'upside_down'], [600, 'rotated_cw']],
    t07_int1_flip: [[500, 'upside_down', 'INT1 before:', 1]],
    t08_guide_wake_on_flip: [[500, 'upside_down', SLEEP, 1], [500, 'upright', SLEEP, 2]],
    t09_guide_wake_on_button: [[500, 'press:A', SLEEP, 1], [700, 'release:A', SLEEP, 1], [500, 'press:B', SLEEP, 2], [700, 'release:B', SLEEP, 2]],
};
// Tests that keep running (deep sleep) are stopped after this long.
// t14: B at 6 s refreshes again; the IL0373's refresh takes its tables' 2.04 s, so it ends after 8 s.
// t08/t09: three boots with a refresh each (the IL0373's take 2.04 s), so on a busy machine more than 9 s.
// t22: the display's 5 s between refreshes, then the refresh to the terminal, after the program's end.
const RUN_FOR = { t08_guide_wake_on_flip: 11000, t09_guide_wake_on_button: 11000, t14_layout_check: 9000, t22_terminal_after_end: 11000 };

const testName = (program) => path.basename(program) === 'code.py'
    ? path.basename(path.dirname(program)) : path.basename(program, '.py');

export function runFor({ program }) { return RUN_FOR[testName(program)]; }

// An event is [ms, action] (ms after the test starts), or [ms, action, text, n]:
// ms after the program prints text for the n-th time, so a slow start or a busy
// machine doesn't move it relative to what the program does.
let scenario = null;
let blackAtPrint = null;      // t22: the glass when the program printed "black"
const allBlack = () => panel.landscape().levels.every((v) => v === 0);
export function onOutput(text, now) {
    scenario?.output(text, now);
    if (/black/.test(text) && blackAtPrint === null) blackAtPrint = { black: allBlack(), refreshes: panel.refreshCount };
}

// The glass as the program left it: looked at when the program ends (run_py.mjs calls atEnd then),
// before the board, as a real one does, refreshes the e-paper to the terminal.  (A program that
// went into deep sleep keeps its picture; those tests run for a set time and are looked at then.)
let atProgramEnd = null;
export function atEnd() {
    atProgramEnd = { view: panel.landscape(), refreshCount: panel.refreshCount, history: panel.history.slice(),
        // (And the NeoPixels and LED as the program left them: once it ends, CircuitPython's status LED powers the
        // four NeoPixels and flashes them, as on a real MagTag: the status LED.)
        pixels: pixels && { shown: pixels.shown(), ignored: pixels.ignoredWhileUnpowered, before: pixels.lastShownBeforePowerOff },
        led: led && { on: led.on, changes: led.changes } };
}

class Scenario {
    constructor(events, start) { this.events = events.slice(); this.start = start; this.seen = ''; this.when = new Map(); this.log = []; }
    output(text, now) {
        this.seen += text;
        for (const e of this.events) {
            const marker = e[2];
            if (!marker) continue;
            const n = this.seen.split(marker).length - 1;
            for (let k = 1; k <= n; k++) if (!this.when.has(marker + '#' + k)) this.when.set(marker + '#' + k, now);
        }
    }
    due(e, now) {
        if (!e[2]) return now - this.start >= e[0];
        const t = this.when.get(e[2] + '#' + (e[3] || 1));
        return t !== undefined && now - t >= e[0];
    }
    tick(now) {
        while (this.events.length && this.due(this.events[0], now)) {
            const [, action] = this.events.shift();
            const [verb, arg] = action.split(':');
            if (verb === 'press') buttons[arg].press();
            else if (verb === 'release') buttons[arg].release();
            else if (verb === 'light') light.setBrightness(Number(arg));
            else if (verb === 'battery') battery.setBattery(Number(arg));
            else accel.setOrientation(action);
            this.log.push(action);
        }
    }
}

export function setup(bus, { program }) {
    // SIM_MAGTAG_PANEL=il0373 runs the tests on the original MagTag's panel;
    // SIM_MAGTAG_USERID=00 on the SSD1680 panel without the column offset.
    ({ panel, accel, buttons: buttonsAttached, pixels, led, light, battery } = attachMagTag(bus, { panel: process.env.SIM_MAGTAG_PANEL || 'ssd1680',
        panelUserId: process.env.SIM_MAGTAG_USERID ? parseInt(process.env.SIM_MAGTAG_USERID, 16) : 0x44 }));
    Object.assign(buttons, buttonsAttached);
    const name = testName(program);
    if (SCENARIOS[name]) { scenario = new Scenario(SCENARIOS[name], bus.now()); bus.addPinDevice(scenario); }
}

// ── independent expectations ──

const luma = (r, g, b) => Math.floor((r * 19 + g * 182 + b * 54) / 255);

/** Panel levels (luma >> 6) for an uncompressed indexed BMP, viewer order. */
function bmpLevels(file) {
    const b = readFileSync(file);
    const off = b.readUInt32LE(10), hdr = b.readUInt32LE(14);
    const w = b.readInt32LE(18), h = b.readInt32LE(22), bpp = b.readUInt16LE(28);
    const ncol = b.readUInt32LE(46) || (1 << bpp);
    const pal = [];
    for (let i = 0; i < ncol; i++) {
        const p = 14 + hdr + 4 * i;
        pal.push(luma(b[p + 2], b[p + 1], b[p]) >> 6);
    }
    const stride = Math.ceil((w * bpp) / 32) * 4;
    const out = new Uint8Array(w * Math.abs(h));
    for (let y = 0; y < Math.abs(h); y++) {
        const row = off + (h > 0 ? Math.abs(h) - 1 - y : y) * stride;
        for (let x = 0; x < w; x++) {
            const bit = x * bpp;
            const idx = (b[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
            out[y * w + x] = pal[idx];
        }
    }
    return { width: w, height: Math.abs(h), levels: out };
}

// ── output helpers ──

function png(file, { width, height, levels }) {
    const gray = [0, 85, 170, 255];
    const raw = Buffer.alloc((width + 1) * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = gray[levels[y * width + x]];
    }
    const crcTable = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc = (buf) => { let c = 0xFFFFFFFF; for (const x of buf) c = crcTable[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const chunk = (type, data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const td = Buffer.concat([Buffer.from(type), data]);
        const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
        return Buffer.concat([len, td, c]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; ihdr[9] = 0;      // 8-bit grayscale
    writeFileSync(file, Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
    ]));
}

const levelAt = (img, x, y) => img.levels[y * img.width + x];

function bbox(img, level) {
    let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        if (levelAt(img, x, y) === level) {
            x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        }
    }
    return x1 < 0 ? 'none' : `(${x0},${y0})-(${x1},${y1})`;
}

export function report(bus, { program }) {
    const lines = [];
    const name = testName(program);
    const { view, refreshCount, history } = atProgramEnd || { view: panel.landscape(), refreshCount: panel.refreshCount, history: panel.history };
    lines.push(`[panel] ${panel.detectedBy || 'User ID never read'}`);
    lines.push(`[panel] refreshes ${refreshCount}`);
    if (name === 't22_terminal_after_end') {
        lines.push(`[panel] when the program printed "black": all black ${blackAtPrint?.black}, refreshes ${blackAtPrint?.refreshes}; some seconds after it ended: all black ${allBlack()}`);
    }
    if (process.env.SIM_DUMP_DIR) {
        mkdirSync(process.env.SIM_DUMP_DIR, { recursive: true });
        png(path.join(process.env.SIM_DUMP_DIR, `${name}.png`), view);
    }
    if (name.includes('gray_levels')) {
        lines.push(`[panel] band levels ${[37, 111, 185, 259].map((x) => levelAt(view, x, 64)).join(' ')}`);
    }
    if (name === 't12_neopixels_led' || name === 't14_layout_check') {
        const px = atProgramEnd?.pixels || { shown: pixels.shown(), ignored: pixels.ignoredWhileUnpowered, before: pixels.lastShownBeforePowerOff };
        lines.push(`[pixels] ${px.shown.map((c) => `(${c.join(',')})`).join(' ')}${px.ignored ? ', data ignored while unpowered' : ''}`
            + (px.before ? `; showed ${px.before.map((c) => `(${c.join(',')})`).join(' ')} until NEOPIXEL_POWER was reset at the end` : ''));
    }
    if (name === 't12_neopixels_led') { const l = atProgramEnd?.led || led; lines.push(`[led] ${l.on ? 'on' : 'off'}, ${l.changes} changes`); }
    if (name === 't14_layout_check') {
        lines.push(`[panel] swatch levels ${[0, 1, 2, 3].map((k) => levelAt(view, 8 + 44 * k + 22, 108)).join(' ')}`);
    }
    if (name === 't03_orientation') {
        lines.push(`[panel] black ${bbox(view, 0)}, dark gray ${bbox(view, 1)}`);
    }
    if (name.includes('_guide_')) {
        // What each refresh put on the glass, compared with the guide's images.
        const images = path.join(path.dirname(program), 'images');
        const known = ['clean', 'dirty'].map((n) => [n, bmpLevels(path.join(images, `${n}.bmp`))]);
        history.forEach((glass, i) => {
            const view = panel.landscape(glass).levels;
            let what = 'something else';
            for (const [n, img] of known) {
                const n0 = img.levels.length;
                if (img.levels.every((v, k) => v === view[k])) what = `${n}.bmp`;
                else if (img.levels.every((v, k) => v === view[n0 - 1 - k])) {
                    what = `${n}.bmp upside down (readable with the board turned over)`;
                }
            }
            lines.push(`[panel] refresh ${i + 1}: ${what}`);
        });
    }
    const m = name.match(/bitmap_(\w+)$/);
    if (m) {
        const expected = bmpLevels(path.join(path.dirname(program), 'images', `${m[1]}.bmp`));
        let diff = 0;
        for (let i = 0; i < expected.levels.length; i++) if (expected.levels[i] !== view.levels[i]) diff++;
        lines.push(`[panel] ${m[1]}.bmp: ${diff} pixels differ from the file`);
    }
    return lines;
}
