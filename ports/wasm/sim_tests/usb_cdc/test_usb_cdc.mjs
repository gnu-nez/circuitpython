// usb_cdc on a board (the Pico 2 W by default): CircuitPython's binding and shared module over port/usb_cdc_sim.c, the
// console's CDC interface the port's serial path (the page's terminal), data a stream to the host computer played by
// the test (bus.usbCdcHost()).  With boot.py enabling data: both objects; enable() refused in code.py; data.connected
// false until the host's terminal opens the port, then true; bytes both ways (data.readline() gets the host's line);
// console.write() and print() one stream, in order.  With no boot.py: data None (off by default, as every real board
// here), the console there.  With boot.py's console=False: the REPL's output reaches no USB terminal, data still works.
//   node sim_tests/usb_cdc/test_usb_cdc.mjs [board]     (from ports/wasm, the board built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BOARD = process.argv[2] || 'raspberry_pi_pico2_w';
// The MagTag's ESP32-S2 has 5 IN endpoints: the console's CDC and data's need 1 + 2 + 2 of them, so, as on the board,
// boot.py turns HID and the drive off to fit (with them, 7: safe mode, USB_TOO_MANY_ENDPOINTS, by usb_desc.c's count;
// simulated safe mode, 2026-12-01).  The other boards have 8.
const FIT = BOARD === 'adafruit_magtag_2.9_grayscale' ? 'import usb_hid, storage\nusb_hid.disable()\nstorage.disable_usb_drive()\n' : '';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
async function run(boot, code, hostSide) {
    const drive = tempDir('usb-cdc-');
    writeFileSync(path.join(drive, 'code.py'), code);
    if (boot) writeFileSync(path.join(drive, 'boot.py'), boot);
    const sim = new Simulator({ board: BOARD, drive });
    await sim.start();
    const host = sim.bus.usbCdcHost();
    sim.runFile('/code.py');
    if (hostSide) await hostSide(sim, host);
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) || /DATA DONE/.test(host.text()) });
    const out = sim.readConsole({ all: true });
    const data = host.text();
    sim.close();
    return { out, data };
}
const a = await run(FIT + 'import usb_cdc\nusb_cdc.enable(console=True, data=True)\n', `import time, usb_cdc
print("objects", usb_cdc.console is not None, usb_cdc.data is not None)
try:
    usb_cdc.enable(console=True, data=False)
except RuntimeError as e:
    print("enable:", e)
d = usb_cdc.data
print("connected before", d.connected)
print("waiting open")
t0 = time.monotonic()
while not d.connected and time.monotonic() - t0 < 5:
    time.sleep(0.05)
print("connected", d.connected)
d.write(b"hello data\\r\\n")
usb_cdc.console.write(b"via console\\r\\n")
print("via print")
d.timeout = 3
time.sleep(0.5)
print("got", d.readline())
print("waiting second")
print("got2", d.readline())
print("done")
`, async (sim, host) => {
    await sim.waitFor({ timeoutMs: 20000, until: () => /waiting open|Error:/.test(sim.readConsole({ all: true })) });
    host.open();
    await sim.waitFor({ timeoutMs: 10000, until: () => /hello data/.test(host.text()) });
    host.write('ping\n');
    await sim.waitFor({ timeoutMs: 15000, until: () => /waiting second|Error:/.test(sim.readConsole({ all: true })) });
    host.write('pong\n');
});
check(!/Traceback/.test(a.out), 'data enabled: the program runs without an error', a.out);
check(/objects True True/.test(a.out), 'boot.py enable(data=True): usb_cdc.console and usb_cdc.data', a.out);
check(/enable: Cannot change USB devices now/.test(a.out), 'usb_cdc.enable() in code.py: "Cannot change USB devices now"', a.out);
check(/connected before False/.test(a.out) && /connected True/.test(a.out), 'data.connected false until the host opens the port (DTR), then true', a.out);
check(a.data === 'hello data\r\n', `the board's data.write reaches the host: ${JSON.stringify(a.data)}`, a.out);
check(/got b'ping\\n'/.test(a.out), "the host's line (sent while the program slept) reaches data.readline()", a.out);
// A line sent while readline() waits in C: only a host that can suspend the whole stack (JSPI) gets a turn then.
if (typeof WebAssembly.Suspending === 'function') {
    check(/got2 b'pong\\n'/.test(a.out), "JSPI: the host's line sent while data.readline() waits in C arrives in that wait", a.out);
} else {
    console.log("SKIP a line sent while data.readline() waits in C: this host can't suspend (no JSPI), so the wait spins in C, as time.sleep does there");
}
const ic = a.out.indexOf('via console'), ip = a.out.indexOf('via print');
check(ic >= 0 && ip > ic, 'console.write() and print(): one stream, in order', a.out);
const b = await run(null, 'import usb_cdc\nprint("defaults", usb_cdc.console is not None, usb_cdc.data)\nprint("done")\n');
check(/defaults True None/.test(b.out), 'no boot.py: the console there, data None (off by default)', b.out);
const c = await run('import usb_cdc\nusb_cdc.enable(console=False, data=True)\n', `import time, usb_cdc
print("HIDDEN from the USB terminal")
d = usb_cdc.data
t0 = time.monotonic()
while not d.connected and time.monotonic() - t0 < 5:
    time.sleep(0.05)
d.write(b"DATA DONE\\r\\n")
`, async (sim, host) => { host.open(); });
check(!/HIDDEN/.test(c.out), "boot.py's console=False: the program's print() reaches no USB terminal", c.out);
check(/DATA DONE/.test(c.data), 'console=False: data still works', c.out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
