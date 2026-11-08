// Devices for the simulated PyPortal Titano's tests: the PyPortal's parts with a 480x320 display.
import path from 'node:path';
import { attachBoard } from '../../../js/boards/adafruit_pyportal.mjs';
let dev = null;
const testName = (p) => (path.basename(p) === 'code.py' ? path.basename(path.dirname(p)) : path.basename(p, '.py'));
class At { constructor(ms, f, bus) { this.ms = ms; this.f = f; this.t0 = bus.now(); this.done = false; } tick(now) { if (!this.done && now - this.t0 >= this.ms) { this.done = true; this.f(); } } }
export function setup(bus, { program }) {
    dev = attachBoard(bus, { display: { width: 480, height: 320 }, adt7410: false });
    if (testName(program) === 't01_display_touch') bus.addPinDevice(new At(300, () => dev.touchscreen.touch(400 / 479, 280 / 319), bus));
}
export function report(bus, { program }) {
    const d = dev.display;
    return [`[display] ${d.width}x${d.height} on ${d.on} madctl 0x${d.madctl.toString(16)} pixels ${[[0, 0], [479, 0], [240, 160], [479, 319]].map(([x, y]) => d.rgb(x, y).join(',')).join(' ')}`];
}
