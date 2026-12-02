// The status LED (TODO L2): CircuitPython's own supervisor/shared/status_leds.c, on each board's real status LED
// (its mpconfigboard.h), driven as main.c and safe_mode.c drive it (port/status_led.c):
//   - once code.py ends: green once (a clean end), red twice (an exception), yellow three times (safe mode), each
//     100 ms on and 300 off, then 5 s, again; at the status intensity at brightness 63 (11 of 255);
//   - the start-up window's yellow, on for 125 ms of each 250;
//   - off while a program runs: a program using the status pixels has them to itself;
//   - white at the REPL;
//   - the CPX's status NeoPixels are all ten of its ring (MICROPY_HW_NEOPIXEL_COUNT 10); the MagTag's four, behind
//     an inverted power pin it powers for the flash; the Pico 2 W's is its single LED (on the CYW43).
// Timings sampled every 10 ms, from the program's start (so the first flash is seen whole): within 60 ms.
//   node sim_tests/status_led/test_status_led.mjs        (from ports/wasm; the CPX, MagTag and Pico 2 W built)
import { Simulator } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got).slice(0, 400)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol = 60) => Math.abs(a - b) <= tol;
// Each change of a reading over ms, as [time, value] from the first sample.
async function watch(read, ms, stop = () => false) {
    const t0 = Date.now(), ch = []; let last;
    while (Date.now() - t0 < ms && !stop()) { const v = read(); if (v !== last) { ch.push([Date.now() - t0, v]); last = v; } await sleep(10); }
    return ch;
}
async function board(name, files, { wait = false } = {}) {
    const drive = tempDir('statusled-');
    for (const [n, c] of Object.entries(files)) writeFileSync(path.join(drive, n), c);
    const sim = new Simulator({ board: name, drive, safeModeWait: wait });
    await sim.start();
    return sim;
}
const ended = (sim) => sim.waitFor({ timeoutMs: 15000, until: () => /Code done running|safe mode because/.test(sim.readConsole({ all: true })) });
const px0 = (sim) => sim.devices.pixels.shown()[0].join(',');
// The cycle's lit stretches: [start, end] of each run of the colour, from the first change seen.
const lit = (ch, colour) => { const r = []; for (let i = 0; i < ch.length; i++) if (ch[i][1] === colour) r.push([ch[i][0], ch[i + 1] ? ch[i + 1][0] : null]); return r; };

{   // The CPX: a clean end, an exception, safe mode.
    for (const [what, code, colour, blinks] of [
        ['a clean end', 'print("x")\n', '0,11,0', 1],
        ['an exception', 'raise ValueError("x")\n', '11,0,0', 2],
        ['safe mode', 'import microcontroller\nmicrocontroller.on_next_reset(microcontroller.RunMode.SAFE_MODE)\nmicrocontroller.reset()\n', '11,11,0', 3],
    ]) {
        const sim = await board('circuitplayground_express', { 'code.py': code });
        sim.runFile('/code.py');                 // (watched from the start: the first flash whole)
        const ch = await watch(() => px0(sim), 7200);
        const on = lit(ch, colour);
        const first = on.slice(0, blinks), next = on[blinks];
        const spaced = first.every(([s, e], i) => e !== null && near(e - s, 100) && (i === 0 || near(s - first[i - 1][0], 400)));
        const again = next && near(next[0] - first[0][0], 400 * blinks + 5000, 120);
        const whole = new Set(sim.devices.pixels.shown().map((c) => c.join(','))).size === 1;
        check(first.length === blinks && spaced && again && whole,
            `the CPX after ${what}: ${colour} ${blinks}x (100 ms on, 300 off), the whole ring, again after 5 s`, ch);
        sim.close();
    }
}
{   // The CPX: the start-up window.
    const sim = await board('circuitplayground_express', { 'code.py': 'print("RUN")\n' }, { wait: true });
    sim.runFile('/code.py');
    const ch = await watch(() => px0(sim), 1100, () => /RUN/.test(sim.readConsole({ all: true })));
    const on = lit(ch, '11,11,0').filter(([, e]) => e !== null);
    check(on.length >= 3 && on.every(([s, e]) => near(e - s, 125)) && on.slice(1).every(([s], i) => near(s - on[i][0], 250)),
        'the CPX\'s start-up window: yellow, 125 ms of each 250', ch);
    sim.close();
}
{   // The CPX: a program with the ring to itself; then white at the REPL; the brightness.
    const sim = await board('circuitplayground_express', {
        'code.py': 'import time, neopixel, board, supervisor\nprint("brightness", supervisor.runtime.rgb_status_brightness)\np = neopixel.NeoPixel(board.NEOPIXEL, 10, brightness=1.0, auto_write=True)\np.fill((40, 0, 40))\nprint("RUNNING")\ntime.sleep(2)\n' });
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => /RUNNING/.test(sim.readConsole({ all: true })) });
    const ch = await watch(() => px0(sim), 1500);
    check(ch.length === 1 && ch[0][1] === '40,0,40', 'the CPX while a program runs: its own colour, the status LED off', ch);
    check(/brightness 63/.test(sim.readConsole({ all: true })), 'supervisor.runtime.rgb_status_brightness: 63, CircuitPython\'s for a NeoPixel', sim.readConsole({ all: true }));
    await ended(sim); await sleep(300);
    sim.replLine('1 + 1');
    await sim.waitFor({ timeoutMs: 5000, until: () => /\n2\r?\n/.test(sim.readConsole({ all: true })) });
    const all = sim.devices.pixels.shown().map((c) => c.join(','));
    check(all.every((c) => c === '11,11,11'), 'the CPX at the REPL: white, the whole ring', all);
    sim.close();
}
{   // The MagTag: four NeoPixels behind an inverted power pin, powered for the flash.
    const sim = await board('adafruit_magtag_2.9_grayscale', { 'code.py': 'print("x")\n' });
    sim.runFile('/code.py');
    const ch = await watch(() => `${sim.devices.pixels.powered ? 'on' : 'off'} ${sim.devices.pixels.shown().map((c) => c.join(',')).join(' ')}`, 1500);
    check(ch.some(([, v]) => v === 'on 0,11,0 0,11,0 0,11,0 0,11,0') && ch[ch.length - 1][1].startsWith('off'),
        'the MagTag after a clean end: its four pixels powered and green, then off and unpowered', ch);
    sim.close();
}
{   // The Pico 2 W: its single LED.
    const sim = await board('raspberry_pi_pico2_w', { 'code.py': 'print("x")\n' });
    sim.runFile('/code.py');
    const ch = await watch(() => (sim.devices.led.on ? 'on' : 'off'), 1500);
    check(ch.length >= 2 && ch.some(([, v]) => v === 'on') && ch[ch.length - 1][1] === 'off', 'the Pico 2 W after a clean end: its LED on, then off', ch);
    sim.close();
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
