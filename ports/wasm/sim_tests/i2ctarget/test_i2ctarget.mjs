// i2ctarget (common-hal: the board as an I2C target, js/bus.mjs i2cTargetTransfer) with the I2C controller part
// (js/devices/i2c_controller.mjs), on the Pico 2 W: a program serving a 4-byte register file at 0x40, as an I2C
// peripheral does; the controller writes a register's index and reads two bytes through a repeated start,
// writes a register and reads it back, and finds nobody at 0x41; a request that times out raises ETIMEDOUT.
//   node sim_tests/i2ctarget/test_i2ctarget.mjs        (from ports/wasm, the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('i2ctarget-');
await writeFile(path.join(drive, 'code.py'), `import board, i2ctarget, time
regs = bytearray(b"\\x11\\x22\\x33\\x44")
index = 0
with i2ctarget.I2CTarget(board.GP5, board.GP4, (0x40,)) as target:
    print("serving")
    time.sleep(0.5)       # (the controller's transfers queue meanwhile: request()'s wait doesn't return to the host)
    while True:
        try:
            r = target.request(timeout=2)
        except OSError as e:          # (a timeout raises ETIMEDOUT, as CircuitPython's binding does)
            print("timed out:", e.errno)
            break
        with r:
            if r.is_read:
                n = r.write(regs[index:index + 4])
                print("wrote", n, "from", index, "restart", r.is_restart)
            else:
                b = r.read()
                if len(b) >= 1:
                    index = b[0]
                if len(b) >= 2:
                    regs[index] = b[1]
                print("read", list(b))
print("done")
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'target', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'ctl', type: 'i2c_controller', pins: { scl: 'GP5', sda: 'GP4' } }] } });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 5000, until: () => /serving/.test(sim.readConsole({ all: true })) });
const ctl = sim.devices.custom.ctl;      // (the part by its id)
const race = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r({ timeout: true }), 8000))]);
const step = async (p) => { let r; const done = race(p).then((x) => { r = x; }); await sim.waitFor({ timeoutMs: 9000, until: () => r !== undefined }); await done; return r; };
// (A scripted controller: its transfers queued while the program sleeps, then served in order.  CircuitPython's
// request() waits in a C loop that doesn't return to the host, so a host without JSPI can't send while it waits.)
const pa = ctl.transfer(0x40, [0x02], 2), pb = ctl.transfer(0x40, [0x01, 0x99], 0), pc = ctl.transfer(0x40, [0x01], 1);
const d = await ctl.transfer(0x41, [0x00], 1);
const a = await step(pa), b = await step(pb), c = await step(pc);
await sim.waitFor({ timeoutMs: 9000, until: () => /\ndone/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(a.acked && JSON.stringify(a.data) === '[51,68]' && /read \[2\]/.test(out) && /wrote 2 from 2 restart True/.test(out),
    `a register's index written, then two bytes read through a repeated start: ${JSON.stringify(a)}`, out);
check(b.acked && /read \[1, 153\]/.test(out), `a register written: ${JSON.stringify(b)}`, out);
check(c.acked && JSON.stringify(c.data) === '[153]', `and read back: ${JSON.stringify(c)}`, out);
check(d.acked === false, `nobody at 0x41: not acknowledged (${JSON.stringify(d)})`, out);
check(/timed out: 110/.test(out) && /\ndone/.test(out), 'request(timeout=2) with nothing coming raises ETIMEDOUT (110), as CircuitPython\'s binding does', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
