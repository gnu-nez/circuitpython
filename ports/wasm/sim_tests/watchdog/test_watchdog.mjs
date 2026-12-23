// watchdog (microcontroller.watchdog) as each chip family's CircuitPython port has it (common-hal/watchdog):
// RP2 (the Pico 2 W: the timeout at most 8, RAISE not implemented, a starved RESET watchdog resets the board
// with reason WATCHDOG, and stays on after a crash but not after a normal end), SAMD51 (the PyPortal: at
// most 16, RAISE not implemented), ESP32-S2 (the MagTag: RAISE raises WatchDogTimeout) and nRF52840 (the
// Bluefruit: RAISE, and RESET's timeout can't change).
//   node sim_tests/watchdog/test_watchdog.mjs        (from ports/wasm, after building those boards)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
async function run(board, code, until, ms = 6000) {
    const drive = await tempDir('watchdog-');
    await writeFile(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board, drive });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: ms, minMs: until ? 0 : ms - 1000, until: until ? () => until.test(sim.readConsole({ all: true })) : () => false });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
}
const TWICE = (first) => `import microcontroller, watchdog, time
w = microcontroller.watchdog
n = microcontroller.nvm
if n[0] != 0x57:
    n[0] = 0x57
${first}
else:
    n[0] = 0
    print("run again:", microcontroller.cpu.reset_reason)
`;
let out = await run('raspberry_pi_pico2_w', TWICE(`    try:
        w.timeout = 9
    except ValueError as e:
        print("9:", e)
    w.timeout = 2       # (first: since CircuitPython 11 a mode with no timeout set raises "Invalid timeout")
    try:
        w.mode = watchdog.WatchDogMode.RAISE
    except NotImplementedError:
        print("RAISE: NotImplementedError")
    w.mode = watchdog.WatchDogMode.RESET
    t = time.monotonic()
    while time.monotonic() - t < 3:
        w.feed()
        time.sleep(0.5)
    print("fed: still running")
    while True:
        time.sleep(0.1)`), /run again/, 12000);
check(/9: timeout must be <= 8/.test(out), 'RP2: the timeout at most 8 ("timeout must be <= 8")', out);
check(/RAISE: NotImplementedError/.test(out), 'RP2: RAISE mode not implemented', out);
check(/fed: still running[\s\S]*run again: microcontroller\.ResetReason\.WATCHDOG/.test(out), 'RP2: fed it holds off; starved it resets the board, reset_reason WATCHDOG', out);
out = await run('raspberry_pi_pico2_w', TWICE(`    w.timeout = 1
    w.mode = watchdog.WatchDogMode.RESET
    raise RuntimeError("crashed")`), /run again/);
check(/run again: microcontroller\.ResetReason\.WATCHDOG/.test(out), 'a RESET watchdog stays on after a crash: the board resets', out);
out = await run('raspberry_pi_pico2_w', TWICE(`    w.timeout = 1
    w.mode = watchdog.WatchDogMode.RESET
    print("ends normally")`), null, 4000);
check(/ends normally/.test(out) && !/run again/.test(out), 'a RESET watchdog goes after a normal end: no reset', out);
const RAISE = `import microcontroller, watchdog, time
w = microcontroller.watchdog
w.timeout = 1
w.mode = watchdog.WatchDogMode.RAISE
t = time.monotonic()
try:
    while True:
        time.sleep(0.1)
except watchdog.WatchDogTimeout:
    print("WatchDogTimeout after %.1f s; mode %s" % (time.monotonic() - t, w.mode))
w.mode = watchdog.WatchDogMode.RESET
try:
    w.timeout = 3
    print("timeout changed in RESET")
except RuntimeError as e:
    print("RuntimeError:", e)
w.mode = None
print("done")
`;
out = await run('adafruit_magtag_2.9_grayscale', RAISE, /done/);
check(/WatchDogTimeout after 1\.0 s; mode None/.test(out) && /timeout changed in RESET/.test(out), 'ESP32-S2 (MagTag): RAISE raises WatchDogTimeout; RESET\'s timeout can change', out);
out = await run('circuitplayground_bluefruit', RAISE, /done/);
check(/WatchDogTimeout after 1\.0 s; mode None/.test(out) && /RuntimeError: timeout cannot be changed once mode is set to RESET/.test(out), 'nRF52840 (Bluefruit): RAISE raises WatchDogTimeout; RESET\'s timeout can\'t change', out);
out = await run('adafruit_pyportal', `import microcontroller, watchdog
w = microcontroller.watchdog
try:
    w.timeout = 17
except ValueError as e:
    print("17:", e)
w.timeout = 16
try:
    w.mode = watchdog.WatchDogMode.RAISE
except NotImplementedError:
    print("RAISE: NotImplementedError")
print("done")
`, /done/);
check(/17: timeout must be <= 16/.test(out) && /RAISE: NotImplementedError/.test(out), 'SAMD51 (PyPortal): the timeout at most 16; RAISE mode not implemented', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
