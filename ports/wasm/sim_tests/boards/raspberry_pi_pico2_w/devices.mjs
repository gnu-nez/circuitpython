// The Pico 2 W's test set-up: its board model (js/boards/raspberry_pi_pico2_w.mjs), and the
// power switched to a battery part-way through t03.
import path from 'node:path';
import { attachBoard } from '../../../js/boards/raspberry_pi_pico2_w.mjs';
let dev = null;
const testName = (p) => (path.basename(p) === 'code.py' ? path.basename(path.dirname(p)) : path.basename(p, '.py'));
class At { constructor(ms, f, bus) { this.ms = ms; this.f = f; this.t0 = bus.now(); this.done = false; } tick(now) { if (!this.done && now - this.t0 >= this.ms) { this.done = true; this.f(); } } }
export function setup(bus, { program }) {
    dev = attachBoard(bus);
    if (testName(program) === 't03_power') bus.addPinDevice(new At(400, () => dev.power.set(false, 3.7), bus));
}
export function report(bus, { program }) {
    if (testName(program) === 't02_led') return [`[led] ${dev.led.on ? 'on' : 'off'} after ${dev.led.changes} changes`];
    return [];
}
