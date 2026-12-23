// sim_tests/custom/test_custom_board.mjs — custom boards (js/custom/): the pin tables, the file's
// checks, a link, and a program on a custom board (a Pico 2 W with parts wired on) through MCP's
// simulator and the Node runner.
//   node sim_tests/custom/test_custom_board.mjs
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCustomBoard, encodeCustomBoard, decodeCustomBoard, FORMAT } from '../../js/custom/board.mjs';
import { Simulator, BOARDS } from '../../mcp/simulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..', '..');
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const boardFile = path.join(here, 'pico-parts.json');

// The pin tables are the boards' pins.c and chips' pins.h as they are now.
let fresh = true;
try { execFileSync(process.execPath, [path.join(root, 'tools', 'gen-pin-tables.mjs'), '--check']); } catch { fresh = false; }
check(fresh, 'js/boards/pin-tables.json is up to date with the boards\' pins.c');

// The checks: every problem said at once.
const bad = readCustomBoard({ format: FORMAT, name: 'Bad', base: 'raspberry_pi_pico2_w', parts: [
    { type: 'button', pins: { pin: 'GP10' } }, { type: 'led', pins: { pin: 'GP10' } }, { type: 'rotary_encoder', pins: { a: 'GP99' } },
    { type: 'si7021', i2c: { scl: 'GP5', sda: 'GP4' } }, { type: 'si7021', i2c: { scl: 'GP5', sda: 'GP4' } }, { type: 'lis3dh', address: '0x30' }, { type: 'servo' }] }, { knownBases: Object.keys(BOARDS) });
check(!bad.ok && bad.errors.length === 6 && /already button-1\.pin's/.test(bad.errors[0]) && /no pin "GP99"/.test(bad.errors[1]) && /needs its "b" pin/.test(bad.errors[2])
    && /0x40 is already si7021-4's/.test(bad.errors[3]) && /0x18 or 0x19, not 0x30/.test(bad.errors[4]) && /no part type "servo"/.test(bad.errors[5]),
    `a wrong board: each problem said (${bad.errors.length}): ${bad.errors.map((e) => e.split(':')[0]).join(', ')}`);
// The base board's own parts: a part on one of their pins is said (a warning), a free port or the
// board's own I2C bus isn't.
const shared = readCustomBoard({ format: FORMAT, name: 'Share', base: 'adafruit_magtag_2.9_grayscale', parts: [
    { type: 'button', pins: { pin: 'D10' } }, { type: 'led', pins: { pin: 'D13' } }, { type: 'button', pins: { pin: 'BUTTON_A' } }, { type: 'si7021' }] });
check(shared.ok && shared.warnings.length === 2 && /pin 13 is .*LED · D13 \(Red LED\)/.test(shared.warnings[0]) && /pin 15 is .*BUTTON_A/.test(shared.warnings[1]),
    `the MagTag's own pins: ${shared.warnings.map((w) => w.split(';')[0]).join(' / ')} (D10, a STEMMA port, and the Si7021 on its I2C: nothing said)`);
const good = JSON.parse(readFileSync(boardFile, 'utf8'));
check(readCustomBoard(good).ok && JSON.stringify(await decodeCustomBoard(await encodeCustomBoard(good))) === JSON.stringify(good), 'pico-parts.json reads, and goes into a link and back');

// A program on it, in MCP's simulator: the parts answer as wired.
{
    const drive = tempDir('cb-');
    writeFileSync(path.join(drive, 'code.py'), readFileSync(path.join(here, 'parts_code.py')));
    const sim = new Simulator({ drive, custom: good });
    await sim.start();
    sim.runFile('/code.py');
    const t0 = performance.now();
    let pressed = false, ledWhileRunning = null;     // (read while it runs: CircuitPython resets the pins when code.py ends)
    while (!/done|Error/.test(sim.log) && performance.now() - t0 < 15000) {
        if (!pressed && /button True/.test(sim.log)) { ledWhileRunning = sim.devices.custom.led.on; sim.devices.custom.button.press(); pressed = true; }
        await new Promise((r) => setTimeout(r, 30));
    }
    const d = sim.devices.custom, shown = d.strip.shown();
    check(sim.board === 'raspberry_pi_pico2_w' && /i2c \['0x40'\]/.test(sim.log) && /pot 0\.5\b/.test(sim.log) && ledWhileRunning === true
        && JSON.stringify(shown[0]) === JSON.stringify([255, 0, 0]) && /button True pot 0\.5[\s\S]*button False/.test(sim.log),
        `MCP's simulator, CUSTOM - ${good.name} on ${sim.board}: ${sim.log.match(/i2c \[.*?\]/)?.[0]}, pot ${sim.log.match(/pot ([\d.]+)/)?.[1]}, LED ${ledWhileRunning ? 'on' : 'off'} while it ran, pixel 0 ${JSON.stringify(shown[0])}, the button ${/button False/.test(sim.log) ? 'pressed' : 'not seen'}`);
    sim.close();
}

// A rotary encoder on a custom board: turned three detents, then one back, rotaryio counts them; its push switch
// reads low while pressed.  (Before 478 the part wasn't told of the program's pin reads, so a turn never reached it.)
{
    const drive = tempDir('cb-enc-');
    writeFileSync(path.join(drive, 'code.py'), ['import time, board, rotaryio, digitalio',
        'enc = rotaryio.IncrementalEncoder(board.GP10, board.GP11)', 'sw = digitalio.DigitalInOut(board.GP12)', 'sw.pull = digitalio.Pull.UP',
        'print("ready", enc.position, sw.value)', 'last = 0', 't = time.monotonic()',
        'while time.monotonic() - t < 6 and not (last == 2 and not sw.value):',
        '    if enc.position != last:', '        last = enc.position', '        print("position", last)', '    time.sleep(0.005)',
        'print("end", enc.position, "pressed" if not sw.value else "released")'].join('\n'));
    const sim = new Simulator({ drive, custom: { format: FORMAT, name: 'Encoder', base: 'raspberry_pi_pico2_w',
        parts: [{ id: 'knob', type: 'rotary_encoder', pins: { a: 'GP10', b: 'GP11', button: 'GP12' } }] } });
    await sim.start();
    sim.runFile('/code.py');
    const knob = sim.devices.custom.knob, t0 = performance.now();
    let step = 0;
    while (!/end|Error/.test(sim.log) && performance.now() - t0 < 15000) {
        if (step === 0 && /ready 0 True/.test(sim.log)) { knob.turn(3); step = 1; }
        else if (step === 1 && /position 3/.test(sim.log)) { knob.turn(-1); step = 2; }
        else if (step === 2 && /position 2/.test(sim.log)) { knob.press(true); step = 3; }
        await new Promise((r) => setTimeout(r, 20));
    }
    check(/position 3[\s\S]*position 2[\s\S]*end 2 pressed/.test(sim.log) && knob.turned === 2,
        `a custom board's rotary encoder: three detents and one back reach rotaryio, the switch reads pressed (${(sim.log.match(/position -?\d+|end .*/g) || []).join(', ') || sim.log.slice(-160)})`);
    sim.close();
}

// The Node runner: --custom.
{
    const build = path.join(root, 'build-raspberry_pi_pico2_w-browser', 'circuitpython.wasm');
    let out = '';
    try { out = execFileSync(process.execPath, [path.join(root, 'sim_tests', 'run_py.mjs'), '--custom', boardFile, build, path.join(here, 'parts_code.py')], { cwd: root, encoding: 'utf8', timeout: 30000 }); } catch (e) { out = String(e.stdout || e.message); }
    check(/i2c \['0x40'\]/.test(out) && /pot 0\.5/.test(out) && /done/.test(out), `run_py.mjs --custom: ${(out.match(/i2c \[.*?\]|pot [\d.]+|done/g) || []).join(', ') || out.slice(0, 200)}`);
}

console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
