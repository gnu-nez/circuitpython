// The MagTag's speaker: PWM on board.SPEAKER (js/devices/pwm-speaker.mjs),
// heard while SPEAKER_ENABLE is high: pwmio at 440 then 880 Hz, then
// silence; and, with the bundle (CPWASM_BUNDLE_LIB), simpleio.tone().
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, writeFile, cp, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
async function run(code, libs = []) {
    const drive = await tempDir('beep-');
    await mkdir(path.join(drive, 'lib'));
    for (const l of libs) await cp(path.join(process.env.CPWASM_BUNDLE_LIB, l), path.join(drive, 'lib', l));
    await writeFile(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => sim.state().phase !== 'code' });
    const r = { out: sim.readConsole({ all: true }), tones: sim.audio.history.filter((h) => h.tone).map((h) => h.frequency), sounding: sim.devices.speaker.sounding };
    sim.close();
    return r;
}
const a = await run(['import time, board, digitalio, pwmio', 'en = digitalio.DigitalInOut(board.SPEAKER_ENABLE)', 'en.switch_to_output(True)',
    'p = pwmio.PWMOut(board.SPEAKER, frequency=440, duty_cycle=0x8000, variable_frequency=True)', 'time.sleep(0.2)',
    'p.frequency = 880', 'time.sleep(0.2)', 'p.duty_cycle = 0', 'print("beeped")'].join('\n'));
check(/beeped/.test(a.out) && a.tones.join() === '440,880' && !a.sounding, `pwmio on board.SPEAKER: tones ${a.tones.join(', ')} Hz, then silent`);
if (process.env.CPWASM_BUNDLE_LIB) {
    const b = await run(['import board, digitalio, simpleio', 'en = digitalio.DigitalInOut(board.SPEAKER_ENABLE)', 'en.switch_to_output(True)',
        'simpleio.tone(board.SPEAKER, 523, duration=0.1)', 'simpleio.tone(board.SPEAKER, 659, duration=0.1)', 'print("tunes")'].join('\n'), ['simpleio.py']);
    check(/tunes/.test(b.out) && b.tones.includes(523) && b.tones.includes(659) && !b.sounding, `simpleio.tone(): ${b.tones.join(', ')} Hz, then silent`);
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
