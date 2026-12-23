// Devices for the simulated Circuit Playground Express's tests, and scripted
// handling of the board per test.
import path from 'node:path';
import { attachBoard, attachPart } from '../../../js/boards/circuitplayground_express.mjs';
import { AudioSink } from '../../../js/audio/sink.mjs';
import { miniRemoteBytes } from '../../../js/devices/ir.mjs';

let sink = null;

let dev = null;
// [ms after start, action]: press:A, release:A, switch:right, touch:A1, untouch:A1,
// orientation (upright, face_down...), temp:30, light:0.8
const SCENARIOS = {
    t04_cp_modules: [[300, 'sound:0.8']],
    t05_rotary_encoder: [[200, 'turn:3', 'sampling', 1], [500, 'turn:-5', 'sampling', 1]],
    t06_ir: [[300, 'ir:Vol+']],
    t08_ir_protocols: [[300, 'irsend:sony'], [700, 'irsend:samsung'], [1100, 'irsend:rc5']],
    t07_ir_repeat_mic: [[0, 'sound:0.5'], [200, 'irhold:Vol+'], [580, 'irrelease']],
    t10_tap: [[600, 'tap:1'], [2000, 'tap:2']],
    t02_cp_inputs: [[300, 'press:A'], [300, 'switch:right'], [300, 'touch:A3'], [300, 'temp:30'], [300, 'light:0.9'], [300, 'upright']],
};
const testName = (p) => (path.basename(p) === 'code.py' ? path.basename(path.dirname(p)) : path.basename(p, '.py'));

// An event is [ms, action] (ms after the test starts), or [ms, action, text, n]:
// ms after the program prints text for the n-th time, so a slow start or a busy
// machine doesn't move it relative to what the program does.
let scenario = null;
export function onOutput(text, now) { scenario?.output(text, now); }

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
            const [verb, arg] = this.events.shift()[1].split(':');
            if (verb === 'press') dev.buttons[arg].press();
            else if (verb === 'release') dev.buttons[arg].release();
            else if (verb === 'switch') dev.slideSwitch.set(arg);
            else if (verb === 'touch') dev.touch[arg].touch(true);
            else if (verb === 'untouch') dev.touch[arg].touch(false);
            else if (verb === 'temp') dev.thermistor.setTemperature(Number(arg));
            else if (verb === 'light') dev.light.setBrightness(Number(arg));
            else if (verb === 'sound') dev.microphone.setLevel(Number(arg));
            else if (verb === 'tap') dev.accel.tap({ double: arg === '2' });
            else if (verb === 'turn') dev.encoder.turn(Number(arg));
            else if (verb === 'ir') dev.irReceiver.sendNec(miniRemoteBytes(arg));
            else if (verb === 'irhold') dev.irReceiver.hold(miniRemoteBytes(arg));
            else if (verb === 'irsend') dev.irReceiver.sendIr(arg, arg === 'sony' ? { command: 21, address: 1 } : arg === 'rc5' ? { address: 0, command: 12 } : {});
            else if (verb === 'irrelease') dev.irReceiver.release();
            else dev.accel.setOrientation(verb);
        }
    }
}

export function setup(bus, { program }) {
    dev = attachBoard(bus);
    sink = bus.attachAudio(new AudioSink());     // no speaker here: recorded, with a pitch estimate
    if (testName(program) === 't05_rotary_encoder') dev.encoder = attachPart(bus, 'rotary_encoder', ['A2', 'A3']);
    // The ring's frames as written: once code.py ends, CircuitPython's status LED writes the whole ring in one colour
    // (the CPX's status NeoPixels are all ten: its real mpconfigboard.h, MICROPY_HW_NEOPIXEL_COUNT 10), so the
    // program's own last frame is the last with more than one colour (t03's: red and blue).
    if (testName(program) === 't03_cp_outputs') {
        const write = dev.pixels.pixelData.bind(dev.pixels);
        dev.pixelFrames = [];
        dev.pixels.pixelData = (bytes) => { write(bytes); dev.pixelFrames.push(dev.pixels.shown().map((c) => c.join(','))); };
    }
    const s = SCENARIOS[testName(program)];
    if (s) { scenario = new Scenario(s, bus.now()); bus.addPinDevice(scenario); }
}

export function report(bus, { program }) {
    const name = testName(program), lines = [];
    if (name === 't08_ir_protocols') lines.push(`[ir led] ${dev.irLed.sent.map((x) => JSON.stringify(x.code)).join(' ')}`);
    if (name === 't06_ir') lines.push(`[ir led] ${dev.irLed.sent.map((x) => JSON.stringify(x.nec)).join(' ')}`);
    if (name === 't03_cp_outputs') {
        const own = [...dev.pixelFrames].reverse().find((f) => new Set(f).size > 1) || dev.pixels.shown().map((c) => c.join(','));
        lines.push(`[pixels] ${own.join(' ')}`);
        const status = dev.pixelFrames.filter((f) => new Set(f).size === 1 && f[0] !== '0,0,0').map((f) => f[0]);
        lines.push(`[status] after the end, the whole ring ${status.length ? status[0] : 'not lit'} (green, at CircuitPython's status brightness)`);
        lines.push(`[led] ${dev.led.on ? 'on' : 'off'} (${dev.led.changes} changes: its pin is reset when code.py ends)`);
        const t = sink.history[0];
        lines.push(t ? `[audio] ${t.frequency} Hz tone, ${t.loop ? 'looping' : 'once'}; still playing: ${sink.status().playing.length}` : '[audio] nothing played');
    }
    return lines;
}
