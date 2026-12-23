// Real pins over USB, stage 1 (js/realpins/): a simulated board's output pins mirrored onto a "real"
// CircuitPython board through its raw REPL.  The real board is a second simulated Pico 2 W, at its
// REPL, whose serial input is the mirror's transport: so the raw REPL answering is CircuitPython's
// own.  Its LEDs on GP15 and GP16 show what the mirror did to its pins.
//   node sim_tests/realpins/test_mirror.mjs     (from ports/wasm, after building the Pico 2 W)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';
import { RawRepl } from '../../js/realpins/raw-repl.mjs';
import { PinMirror } from '../../js/realpins/mirror.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

// B: the "real" board, at its REPL, with LEDs where the mirror will drive.
const real = new Simulator({ board: 'raspberry_pi_pico2_w', drive: await tempDir('real-'),
    custom: { format: 'cpwasm-custom-board/1', name: 'the real board', base: 'raspberry_pi_pico2_w',
        parts: [{ id: 'led15', type: 'led', pins: { pin: 'GP15' } }, { id: 'led16', type: 'led', pins: { pin: 'GP16' } }] } });
await real.start();
real._ex.cp_start_repl();
let running = true;
const pump = (async () => { while (running) await real.waitFor({ timeoutMs: 50, minMs: 50 }).catch(() => {}); })();
const listeners = [];
real.onOutput = (text) => { for (const fn of listeners) fn(text); };
const transport = { write: (text) => real.typeInput(text), onData: (fn) => listeners.push(fn) };

// The raw REPL itself.
const repl = new RawRepl(transport);
await repl.enter();
const r1 = await repl.exec('print(6 * 7)');
check(r1.out.trim() === '42' && r1.err === '', `the raw REPL: a command's output (${JSON.stringify(r1)})`);
const r2 = await repl.exec('1/0');
check(/ZeroDivisionError/.test(r2.err), 'the raw REPL: an error comes back as the error part');

// A: the simulated board, its program blinking GP15, then GP16 on, then GP16 released.
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive: await tempDir('sim-') });
await sim.start();
const mirror = new PinMirror(repl, { pins: { 15: 'GP15', 16: 'GP16' } });
await mirror.start();
sim.bus.addPinDevice(mirror);
await sim.writeDriveFile('t.py', [
    'import board, digitalio, time',
    'a = digitalio.DigitalInOut(board.GP15); a.switch_to_output()',
    'b = digitalio.DigitalInOut(board.GP16); b.switch_to_output()',
    'for i in range(3):',
    '    a.value = True; time.sleep(0.3); a.value = False; time.sleep(0.3)',
    'b.value = True',
    'print("both set")',
    'time.sleep(0.8)',
    'b.deinit()',
    'print("released")',
    'time.sleep(0.8)',
].join('\n'));
const led15 = real.devices.custom.led15, led16 = real.devices.custom.led16;
let blinks = 0, last = false, at = null;
sim.runFile('/t.py');
const watch = setInterval(() => { const on = Boolean(led15.on); if (on && !last) blinks++; last = on; }, 20);
await sim.waitFor({ timeoutMs: 20000, minMs: 50, pattern: /both set/ });
const t16 = Date.now();
await sim.waitFor({ timeoutMs: 2000, minMs: 20, until: () => led16.on });
const lag = Date.now() - t16;
const bothSet = { gp15: Boolean(led15.on), gp16: Boolean(led16.on) };
await sim.waitFor({ timeoutMs: 20000, minMs: 50, pattern: /released/ });
await sim.waitFor({ timeoutMs: 2000, minMs: 400 });
const afterRelease = Boolean(led16.on);
await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => sim.state().phase !== 'code' });
clearInterval(watch);
check(blinks === 3, `GP15's three blinks on the simulated board lit the real board's GP15 LED three times (${blinks})`);
check(!bothSet.gp15 && bothSet.gp16, `then GP15 off and GP16 on, on the real board too (${JSON.stringify(bothSet)}; GP16 there ${lag} ms after the program set it)`);
check(!afterRelease, 'GP16 released on the simulated board (deinit): an input on the real board, its LED dark');
check(mirror.errors.length === 0, `no errors from the real board (${mirror.errors.length})`);
const real16 = await repl.exec('print(_rp["GP16"].direction)');
check(/INPUT/.test(real16.out), `the real board's GP16 is an input (${real16.out.trim()})`);

// A pin name the real board hasn't: the board's error, reported.
const bad = new PinMirror(repl, { pins: { 17: 'NO_SUCH_PIN' } });
bad.running = true;
bad.onPinChanged(17, 1, sim.bus);
await bad.flush();
check(bad.errors.length === 1 && /AttributeError|NO_SUCH_PIN/.test(bad.errors[0]), `a pin the real board hasn't: its error reported (${(bad.errors[0] || '').split('\n').pop()})`);

await mirror.stop();
running = false;
await pump;
sim.close(); real.close();
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
