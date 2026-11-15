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
// The screen is looked at while the program runs (when it prints its marker): once it has ended the
// display is back at the terminal, as on a board.
const seen = {};
const redPoints = () => [20, 100, 220, 300].flatMap((x) => [20, 90, 150, 220].map((y) => dev.display.rgb(x, y).join(','))).filter((c) => c === '255,0,0').length;
export function onOutput(text) {
    const d = dev.display;
    if (/drawn/.test(text)) seen.t02 = `[display] on ${d.on} madctl 0x${d.madctl.toString(16)} pixels ${[[0, 0], [319, 0], [10, 120], [319, 239]].map(([x, y]) => d.rgb(x, y).join(',')).join(' ')}`;
    if (/red/.test(text)) seen.t08 = redPoints();
}
// t08 goes on a second after its program has ended, for the display's next refreshes.
export function runFor({ program }) { return testName(program) === 't08_display_after_end' ? 1500 : null; }
export function report(bus, { program }) {
    const name = testName(program), lines = [];
    if (name === 't02_display') lines.push(seen.t02 ?? '[display] not seen while the program ran');
    if (name === 't08_display_after_end') lines.push(`[display] red at ${seen.t08} of 16 points while the program ran, at ${redPoints()} of 16 after it ended`);
    return lines;
}
