// The Learning Guide's CPB Morse Code Paddle (Tim Cocks for Adafruit, MIT; guide_cpb_morse/, vendored unchanged) on the
// Circuit Playground Bluefruit with usb_audio, the host computer played by the test (bus.usbAudioHost()):
//   1. As published: its boot.py passes bits_per_sample to usb_audio.enable(), which CircuitPython 10.3.2 hasn't
//      (ISSUES-adafruit-circuitpython.md T), so boot.py raises TypeError and code.py finds no microphone, as on a board.
//   2. With that one argument removed (the test checks the change is exactly that): the paddle on A1 (active low) sends
//      the guide's tone, note 60 (261.6 Hz), to the host while held and nothing after; button A plays its Morse message.
//   node sim_tests/usb_audio/test_usb_audio_morse.mjs        (from ports/wasm, the Bluefruit built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../../mcp/simulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const A1 = 2;                          // P0_02 (chips/nrf52840/pins.h: port * 32 + pin): a pad, driven directly
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const freq = (s, rate) => {
    let n = 0, first = -1, last = -1;
    for (let i = 0; i + 1 < s.length; i++) if (s[i] < 0 && s[i + 1] >= 0) { n++; if (first < 0) first = i; last = i; }
    return n > 1 ? (n - 1) * rate / (last - first) : 0;
};
const rms = (s) => s.length ? Math.sqrt(s.reduce((a, v) => a + v * v, 0) / s.length) : 0;
const boot = readFileSync(path.join(here, 'guide_cpb_morse', 'boot.py'), 'utf8');
const code = readFileSync(path.join(here, 'guide_cpb_morse', 'code.py'), 'utf8');

async function run(bootText, body) {
    const drive = tempDir('usb-audio-morse-');
    writeFileSync(path.join(drive, 'boot.py'), bootText);
    writeFileSync(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'circuitplayground_bluefruit', drive });
    await sim.start();
    sim.bus.drivePin(A1, 1);            // the paddle's jack: open (the pin pulled up)
    const host = sim.bus.usbAudioHost();
    sim.runFile('/code.py');
    const wait = (ms) => sim.waitFor({ timeoutMs: ms, until: () => false }).catch(() => {});
    const r = await body(sim, host, wait);
    const out = sim.readConsole({ all: true });
    sim.close();
    return { ...r, out };
}

// 1. As published.
{
    const { out } = await run(boot, async (sim, host, wait) => { await wait(3000); return {}; });
    check(/TypeError: unexpected keyword argument 'bits_per_sample'/.test(out), 'as published: boot.py\'s usb_audio.enable(..., bits_per_sample=16, ...) raises TypeError on 10.3.2', out);
    check(/AttributeError: 'NoneType' object has no attribute 'play'/.test(out), 'as published: code.py finds no microphone (usb_audio.usb_microphone None), so mic.play fails', out);
}
// 2. With the one argument removed.
{
    const fixed = boot.replace('bits_per_sample=16, ', '');
    const changes = boot.split('bits_per_sample=16, ').length - 1;
    check(changes === 1 && !/bits_per_sample/.test(fixed), 'the fix is exactly one change: "bits_per_sample=16, " removed from boot.py', boot);
    const r = await run(fixed, async (sim, host, wait) => {
        await wait(2500);
        host.listen();
        await wait(300);
        host.clear();
        sim.bus.drivePin(A1, 0);        // the paddle closed
        await wait(800);
        const held = host.samples();
        host.clear();
        sim.bus.drivePin(A1, 1);        // released
        await wait(500);
        const after = host.samples();
        host.clear();
        sim.devices.buttons.A.press();  // button A (the board model's: it drives its pin, so not drivePin)
        await wait(150);
        sim.devices.buttons.A.release();
        await wait(3000);
        const message = host.samples();
        return { held, after, message };
    });
    check(!/Traceback/.test(r.out), 'corrected: boot.py and code.py run without an error', r.out);
    const f = freq(r.held.subarray(r.held.length >> 2), 16000);
    check(r.held.length > 6000 && Math.abs(f - 261.63) < 261.63 * 0.02, `corrected: the paddle held sends note 60 to the host: ${r.held.length} samples, ${f.toFixed(1)} Hz (261.6)`, r.out);
    const tail = r.after.subarray(r.after.length >> 1);
    check(tail.length > 1000 && rms(tail) < rms(r.held) / 20, `corrected: released, the tone stops (rms ${rms(tail).toFixed(0)} against ${rms(r.held).toFixed(0)} held)`, r.out);
    let bursts = 0, on = false;
    for (let i = 0; i + 160 <= r.message.length; i += 160) {     // 10 ms windows
        const loud = rms(r.message.subarray(i, i + 160)) > rms(r.held) / 4;
        if (loud && !on) bursts++;
        on = loud;
    }
    check(bursts >= 3, `corrected: button A plays its Morse message to the host (${bursts} tone bursts in 3 s)`, r.out);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
