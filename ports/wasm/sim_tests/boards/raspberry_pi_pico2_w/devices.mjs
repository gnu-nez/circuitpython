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
// The LED as the program left it (the runner calls atEnd the moment it ends): after that CircuitPython's status LED,
// which on the Pico 2 W is this LED, blinks it (the status LED).
// Its changes count the status LED's start too: status_leds.c's init drives a non-inverted LED on, and the start's
// clear turns it off (2 changes before the program, as on a board); t02's own blinking is the other 8.
let atProgramEnd = null;
export function atEnd() {
    atProgramEnd = { on: dev.led.on, changes: dev.led.changes };
}
export function report(bus, { program }) {
    const l = atProgramEnd || dev.led;
    if (testName(program) === 't02_led') return [`[led] ${l.on ? 'on' : 'off'} after ${l.changes} changes`];
    return [];
}
