// The Crickit with Adafruit's own libraries (adafruit_crickit, adafruit_seesaw,
// adafruit_motor from the bundle: set CPWASM_BUNDLE_LIB to its lib/ folder):
// servos, motors, a drive, the NeoPixels, a signal input and a touch pad,
// on the simulated CPX, which attaches the Crickit when the program looks for it.
//   CPWASM_BUNDLE_LIB=... node sim_tests/boards/circuitplayground_express/test_crickit.mjs
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, cp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';

const B = process.env.CPWASM_BUNDLE_LIB;
if (!B) { console.log('SKIP (set CPWASM_BUNDLE_LIB to an Adafruit bundle lib/ folder)'); process.exit(0); }
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const drive = await tempDir('crickit-');
await mkdir(path.join(drive, 'lib'));
for (const l of ['adafruit_crickit.py', 'adafruit_seesaw', 'adafruit_motor', 'adafruit_pixelbuf.py']) await cp(path.join(B, l), path.join(drive, 'lib', l), { recursive: true });
// As .mpy, as a CPX's user installs them (the bundle for CircuitPython 10's .mpy): compiling their .py source takes more
// than a CPX's heap has, there as here since the memory model (466).  Compiled by this tree's mpy-cross.
const { execFileSync } = await import('node:child_process');
const { readdirSync, statSync, unlinkSync } = await import('node:fs');
const mpyCross = path.join(path.dirname(new URL(import.meta.url).pathname), '../../../../../mpy-cross/build/mpy-cross');
const asMpy = (dir) => {
    for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) asMpy(p);
        else if (f.endsWith('.py')) { execFileSync(mpyCross, ['-o', p.slice(0, -3) + '.mpy', p]); unlinkSync(p); }
    }
};
asMpy(path.join(drive, 'lib'));
await writeFile(path.join(drive, 'code.py'), [
    'import time', 'from adafruit_crickit import crickit',
    'crickit.servo_1.angle = 90', 'crickit.servo_2.angle = 0', 'crickit.dc_motor_1.throttle = 0.5', 'crickit.dc_motor_2.throttle = -1',
    'crickit.drive_1.fraction = 0.25', 'crickit.init_neopixel(3)', 'crickit.neopixel.fill((255, 0, 0))',
    'ss = crickit.seesaw', 'ss.pin_mode(crickit.SIGNAL1, ss.INPUT_PULLUP)', 'touch = crickit.touch_1',
    'print("ready", ss.digital_read(crickit.SIGNAL1), touch.value)',
    'while ss.digital_read(crickit.SIGNAL1):', '    time.sleep(0.01)',
    'while not touch.value:', '    time.sleep(0.01)',
    'print("pressed and touched")'].join('\n'));
const sim = new Simulator({ board: 'circuitplayground_express', drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 15000, until: () => /ready/.test(sim.readConsole({ all: true })) });
const out = sim.devices.crickit?.outputs();
check(/auto-attached a Crickit/.test(sim.readConsole({ all: true })), 'the Crickit is auto-attached when the program looks for it, and the console says so');
check(out && out.servos[0].angle === 90 && out.servos[1].angle === 0 && out.motors[0] === 0.5 && out.motors[1] === -1 && out.drives[0] === 0.25,
    `outputs: servos ${out?.servos.map((s) => s.angle)}, motors ${out?.motors}, drive 1 ${out?.drives[0]}`);
check(out?.neopixels.length === 3 && out.neopixels.every((c) => c.join() === '255,0,0'), 'NeoPixels: 3 red');
check(/ready True False/.test(sim.readConsole({ all: true })), 'a pulled-up signal reads True, an untouched pad False');
sim.devices.crickit?.setSignal(1, 0);
sim.devices.crickit?.touch(1, true);
await sim.waitFor({ timeoutMs: 5000, until: () => /pressed and touched/.test(sim.readConsole({ all: true })) });
check(/pressed and touched/.test(sim.readConsole({ all: true })), 'grounding signal 1 and touching pad 1 reach the program');
sim.close();

// Steppers with adafruit_crickit (adafruit_motor's stepper): 10 steps forward
// and 4 back on the motor terminals, and 6 interleaved half steps on the drives.
const drive2 = await tempDir('crickit-');
await mkdir(path.join(drive2, 'lib'));
for (const l of ['adafruit_crickit.py', 'adafruit_seesaw', 'adafruit_motor', 'adafruit_pixelbuf.py']) await cp(path.join(B, l), path.join(drive2, 'lib', l), { recursive: true });
asMpy(path.join(drive2, 'lib'));
await writeFile(path.join(drive2, 'code.py'), [
    'from adafruit_crickit import crickit', 'from adafruit_motor import stepper',
    'for _ in range(10):', '    crickit.stepper_motor.onestep(direction=stepper.FORWARD)',
    'for _ in range(4):', '    crickit.stepper_motor.onestep(direction=stepper.BACKWARD)',
    'for _ in range(6):', '    crickit.drive_stepper_motor.onestep(style=stepper.INTERLEAVE)',
    'print("stepped")'].join('\n'));
const sim2 = new Simulator({ board: 'circuitplayground_express', drive: drive2 });
await sim2.start();
sim2.runFile('/code.py');
await sim2.waitFor({ timeoutMs: 20000, until: () => sim2.state().phase !== 'code' });
const st = sim2.devices.crickit?.outputs().steppers;
check(/stepped/.test(sim2.readConsole({ all: true })) && st?.motor === 6 && st?.drive === 3, `steppers: motor terminals ${st?.motor} steps (10 forward, 4 back), drives ${st?.drive} (6 half steps)`);
sim2.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
