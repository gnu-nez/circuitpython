// ps2io (common-hal: a PS/2 port) with the PS/2 keyboard part (js/devices/ps2_keyboard.mjs), on the PyPortal: a
// keyboard's replies to reset (FA, then AA), identify (FA, then AB 83) and echo (EE); "Hi" typed as scan-code set
// 2 (Shift around the capital, each key's make and break); and a port with nothing on it, whose command fails
// as a board's does when nobody pulls the clock low (RuntimeError; clear_errors 0x100).
//   node sim_tests/ps2io/test_ps2io.mjs        (from ports/wasm, the PyPortal built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('ps2io-');
await writeFile(path.join(drive, 'code.py'), `import board, ps2io, time
kbd = ps2io.Ps2(board.D4, board.D3)
print("reset", hex(kbd.sendcmd(0xFF)), hex(kbd.popleft()))
print("identify", hex(kbd.sendcmd(0xF2)), [hex(kbd.popleft()) for _ in range(2)])
print("echo", hex(kbd.sendcmd(0xEE)))
print("ready")
time.sleep(0.5)
codes = []
while len(kbd):
    codes.append(kbd.popleft())
print("typed", " ".join("%02x" % c for c in codes))
kbd.deinit()
none = ps2io.Ps2(board.D13, board.SCL)
none.clear_errors()
try:
    none.sendcmd(0xFF)
except RuntimeError:
    print("nothing there: errors", hex(none.clear_errors()))
print("done")
`);
const sim = new Simulator({ board: 'adafruit_pyportal', drive, custom: { format: 'cpwasm-custom-board/1', name: 'ps2', base: 'adafruit_pyportal',
    parts: [{ id: 'kbd', type: 'ps2_keyboard', pins: { data: 'D4', clock: 'D3' } }] } });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 8000, until: () => /ready/.test(sim.readConsole({ all: true })) });
sim.devices.custom.kbd.type('Hi');
await sim.waitFor({ timeoutMs: 8000, until: () => /\ndone|Error/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(/reset 0xfa 0xaa/.test(out), 'reset: FA, then AA (its self-test passed)', out);
check(/identify 0xfa \['0xab', '0x83'\]/.test(out), 'identify: FA, then AB 83 (a keyboard)', out);
check(/echo 0xee/.test(out), 'echo: EE', out);
check(/typed 12 33 f0 33 f0 12 43 f0 43/.test(out), '"Hi" typed: Shift, H made and broken, Shift broken, i made and broken (scan-code set 2)', out);
check(/nothing there: errors 0x100/.test(out), 'nothing on the port: sendcmd raises, clear_errors 0x100 (the clock never went low)', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
