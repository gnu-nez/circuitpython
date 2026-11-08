// Devices for the simulated PyPortal's tests.
import path from 'node:path';
import { attachBoard } from '../../../js/boards/adafruit_pyportal.mjs';
let dev = null;
const testName = (p) => (path.basename(p) === 'code.py' ? path.basename(path.dirname(p)) : path.basename(p, '.py'));
class At { constructor(ms, f, bus) { this.ms = ms; this.f = f; this.t0 = bus.now(); this.done = false; } tick(now) { if (!this.done && now - this.t0 >= this.ms) { this.done = true; this.f(); } } }
export function setup(bus, { program }) {
    dev = attachBoard(bus);
    if (testName(program) === 't03_touch') bus.addPinDevice(new At(300, () => dev.touchscreen.touch(240 / 319, 60 / 239), bus));
}
export function report(bus, { program }) {
    const name = testName(program), lines = [];
    if (name === 't02_display') {
        const d = dev.display;
        lines.push(`[display] on ${d.on} madctl 0x${d.madctl.toString(16)} pixels ${[[0, 0], [319, 0], [10, 120], [319, 239]].map(([x, y]) => d.rgb(x, y).join(',')).join(' ')}`);
    }
    return lines;
}
