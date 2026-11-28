// spitarget (common-hal: the board as an SPI target, js/bus.mjs spiTargetTransfer) with the SPI controller part
// (js/devices/spi_controller.mjs), on the PyPortal: a controller's bytes land in the packet the board loaded and
// the board's come back; a second load_packet before the first is clocked raises as the SAMD port does; and
// wait_transfer with nothing coming gives False at its timeout.
//   node sim_tests/spitarget/test_spitarget.mjs        (from ports/wasm, the PyPortal built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('spitarget-');
await writeFile(path.join(drive, 'code.py'), `import board, spitarget, time
with spitarget.SPITarget(sck=board.D3, mosi=board.D4, miso=board.D13, ss=board.SCL) as t:
    print("ready")
    time.sleep(0.5)       # (the controller's transfer queues meanwhile)
    mosi = bytearray(4)
    miso = bytearray(b"\\x10\\x20\\x30\\x40")
    t.load_packet(mosi, miso)
    print("transfer", t.wait_transfer(timeout=2), list(mosi))
    t.load_packet(bytearray(2), bytearray(2))
    try:
        t.load_packet(bytearray(2), bytearray(2))
    except RuntimeError as e:
        print("again:", e)
    print("nothing comes:", t.wait_transfer(timeout=0.3))
print("done")
`);
const sim = new Simulator({ board: 'adafruit_pyportal', drive, custom: { format: 'cpwasm-custom-board/1', name: 'spi target', base: 'adafruit_pyportal',
    parts: [{ id: 'ctl', type: 'spi_controller', pins: { sck: 'D3', mosi: 'D4', miso: 'D13', cs: 'SCL' } }] } });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 8000, until: () => /ready/.test(sim.readConsole({ all: true })) });
let r;
sim.devices.custom.ctl.transfer([1, 2, 3, 4]).then((x) => { r = x; });
await sim.waitFor({ timeoutMs: 15000, until: () => /\ndone|Error/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(r?.done && JSON.stringify(r.data) === '[16,32,48,64]' && /transfer True \[1, 2, 3, 4\]/.test(out),
    `a transfer: the controller's bytes in the board's packet, the board's back (${JSON.stringify(r)})`, out);
check(/again: Async SPI transfer in progress on this bus, keep awaiting\./.test(out), 'a second load_packet before the first is clocked: the SAMD port\'s RuntimeError', out);
check(/nothing comes: False/.test(out), 'wait_transfer with nothing coming: False at its timeout', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
