// Devices for the simulated Galactic Unicorn's tests.
import path from 'node:path';
import { attachBoard } from '../../../js/boards/pimoroni_galactic_unicorn.mjs';
import { AudioSink } from '../../../js/audio/sink.mjs';
let sink = null;
let dev = null;
const testName = (p) => (path.basename(p) === 'code.py' ? path.basename(path.dirname(p)) : path.basename(p, '.py'));
class At { constructor(ms, f, bus) { this.ms = ms; this.f = f; this.t0 = bus.now(); this.done = false; } tick(now) { if (!this.done && now - this.t0 >= this.ms) { this.done = true; this.f(); } } }
export function setup(bus, { program }) {
    dev = attachBoard(bus);
    sink = bus.attachAudio(new AudioSink());
    if (testName(program) === 't04_dma_size') bus.addPinDevice(new At(300, () => { dev.sample = dev.matrix.rgb(5, 5).join(','); }, bus));
    // (A hand over the sensor: a real Unicorn read 272 so, against about 420 in the room, the default.)
    if (testName(program) === 't03_sound_light') bus.addPinDevice(new At(300, () => dev.light.setBrightness(272 / 65535), bus));
    if (testName(program) === 't02_matrix') bus.addPinDevice(new At(300, () => dev.buttons.A.press(), bus));
}
// The displayio tests' matrix is looked at while the program runs (when it prints its last line): once
// it has ended the display is back at the terminal, as on a board.
const seen = {};
export function onOutput(text) {
    if (/set_pixel:/.test(text)) {
        let m = 0; for (let y = 0; y < 11; y++) for (let x = 0; x < 20; x++) { const [r, g, b] = dev.matrix.rgb(x, y); if (r > 200 && g === 0 && b > 200) m++; }
        seen.t07 = `[matrix] magenta LEDs ${m}`;
    }
    if (/brightness 0\.5/.test(text)) {
        let text2 = 0;
        for (let y = 0; y < 11; y++) for (let x = 18; x < 34; x++) if (dev.matrix.rgb(x, y).every((v) => v > 100)) text2++;
        seen.t06 = `[matrix] at brightness 0.5: ${['0,0', '52,0', '52,10'].map((k) => dev.matrix.rgb(...k.split(',').map(Number)).join(',')).join(' ')}, white text LEDs ${text2}`;
    }
}
export function report(bus, { program }) {
    const name = testName(program), lines = [];
    if (name === 't02_matrix') {
        const at = (x, y) => dev.matrix.rgb(x, y).join(',');
        lines.push(`[matrix] (0,0) ${at(0, 0)}  (52,0) ${at(52, 0)}  (26,5) ${at(26, 5)}  (52,10) ${at(52, 10)}  (10,10) ${at(10, 10)}`);
    }
    if (name === 't05_text') {
        const on = []; for (let y = 0; y < 11; y++) for (let x = 0; x < 53; x++) if (dev.matrix.rgb(x, y)[1] > 0) on.push([x, y]);
        const xs = on.map((p) => p[0]), ys = on.map((p) => p[1]);
        lines.push(`[matrix] lit ${on.length}, x ${Math.min(...xs)}-${Math.max(...xs)}, y ${Math.min(...ys)}-${Math.max(...ys)}`);
    }
    if (name === 't07_library_display') lines.push(seen.t07 ?? '[matrix] not seen while the program ran');
    if (name === 't06_displayio') lines.push(seen.t06 ?? '[matrix] not seen while the program ran');
    if (name === 't04_dma_size') lines.push(`[matrix] 32-bit: (5,5) ${dev.sample}; 8-bit: (5,5) ${dev.matrix.rgb(5, 5).join(',')}`);
    if (name === 't03_sound_light') lines.push(`[audio] ${sink.history[0]?.frequency} Hz, ${sink.history[0]?.loop ? 'looping' : 'once'}`);
    return lines;
}
