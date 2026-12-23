// countio and frequencyio (common-hal; the host counts a pin's edges: js/bus.mjs), with the jumper and
// signal-generator parts (js/devices/signal.mjs).  The Pico 2 W: a PWM output jumpered to a Counter (the
// default edge is FALL, as CircuitPython's), a 1 kHz generator counted on both edges, an output's toggles,
// edge=RISE, the count set and reset, a pin in use refused.  The PyPortal: FrequencyIn of a 2 kHz
// generator and of a PWM output jumpered to it, paused and resumed.
//   node sim_tests/countio/test_countio.mjs       (from ports/wasm, the Pico 2 W and PyPortal built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
async function run(base, parts, code) {
    const drive = await tempDir('countio-');
    await writeFile(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: base, drive, custom: { format: 'cpwasm-custom-board/1', name: 'edges', base, parts } });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => /\ndone|Error/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
}
// (The program reads time.monotonic() and the counter a moment apart: a few milliseconds' worth of edges either way.)
const near = (out, re, tol = 1) => { const m = out.match(re); return !!m && Math.abs(Number(m[1]) - Number(m[2])) <= tol; };

let out = await run('raspberry_pi_pico2_w', [
    { id: 'j1', type: 'jumper', pins: { from: 'GP0', to: 'GP1' } },
    { id: 'gen', type: 'signal_generator', pins: { out: 'GP2' }, options: { frequency: 1000 } },
    { id: 'j2', type: 'jumper', pins: { from: 'GP3', to: 'GP4' } }], `import board, countio, pwmio, digitalio, time
pwm = pwmio.PWMOut(board.GP0, frequency=500, duty_cycle=32768)
c = countio.Counter(board.GP1)
t = time.monotonic(); time.sleep(1); dt = time.monotonic() - t
print("pwm %d %d" % (c.count, round(500 * dt)))
g = countio.Counter(board.GP2, edge=countio.Edge.RISE_AND_FALL)
t = time.monotonic(); time.sleep(0.5); dt = time.monotonic() - t
print("both %d %d" % (g.count, round(2000 * dt)))
o = digitalio.DigitalInOut(board.GP3); o.switch_to_output(False)
k = countio.Counter(board.GP4)
for _ in range(5):
    o.value = True; o.value = False
print("falls", k.count)
o.value = True
print("a rise uncounted", k.count)
k.deinit()
r = countio.Counter(board.GP4, edge=countio.Edge.RISE)
o.value = False; o.value = True; o.value = False; o.value = True
print("rises", r.count)
r.count = 100
o.value = False; o.value = True
print("set", r.count)
r.reset()
print("reset", r.count)
try:
    countio.Counter(board.GP4)
except ValueError as e:
    print("in use:", e)
print("done")
`);
check(near(out, /pwm (\d+) (\d+)/, 2), 'a PWM output (500 Hz) jumpered to a Counter: its falls, frequency x time', out);
check(near(out, /both (\d+) (\d+)/, 6), 'a 1 kHz signal generator, both edges: 2 x frequency x time', out);
check(/falls 5/.test(out) && /a rise uncounted 5/.test(out), 'the default edge is FALL (as CircuitPython\'s): 5 toggles, 5; a rise alone, none', out);
check(/rises 2/.test(out), 'edge=RISE counts rises', out);
check(/set 101/.test(out) && /reset 0/.test(out), 'count set (100, then a rise: 101) and reset()', out);
check(/in use: GP4 in use/.test(out), 'a pin in use is refused, as digitalio refuses it', out);

out = await run('adafruit_pyportal', [
    { id: 'gen', type: 'signal_generator', pins: { out: 'D3' }, options: { frequency: 2000 } },
    { id: 'j', type: 'jumper', pins: { from: 'D4', to: 'SDA' } }], `import board, frequencyio, pwmio, time
f = frequencyio.FrequencyIn(board.D3)
time.sleep(0.1)
print("generator", f.value)
f.pause(); print("paused", f.value)
f.resume(); print("resumed", f.value)
print("capture_period", f.capture_period)
pwm = pwmio.PWMOut(board.D4, frequency=440, duty_cycle=20000)
p = frequencyio.FrequencyIn(board.SDA)
time.sleep(0.1)
print("pwm", p.value)
print("done")
`);
check(/generator 2000/.test(out) && /paused 0/.test(out) && /resumed 2000/.test(out), 'FrequencyIn of a 2 kHz generator: 2000; paused 0; resumed 2000', out);
check(/pwm 440/.test(out), 'FrequencyIn of a PWM output (440 Hz) jumpered to it: 440', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
