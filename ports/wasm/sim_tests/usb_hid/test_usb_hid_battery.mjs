// usb_hid on battery (the MagTag: battery power is the alarm module's setting, sim.setPower): no host enumerates the
// board, so usb_hid.devices is still the default three, but a report can't go: shared-module/usb_hid/Device.c's
// send_report waits up to 2 seconds for the interface to be ready, then raises OSError "USB busy", as on a board running
// from a battery.
//   node sim_tests/usb_hid/test_usb_hid_battery.mjs [board]      (from ports/wasm; a board with alarm, the MagTag by default)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BOARD = process.argv[2] || 'adafruit_magtag_2.9_grayscale';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = tempDir('usb-hid-battery-');
writeFileSync(path.join(drive, 'code.py'), `import time, usb_hid
print("devices", len(usb_hid.devices))
t0 = time.monotonic()
try:
    usb_hid.devices[0].send_report(bytes(8))
    print("sent")
except OSError as e:
    print("battery:", e, round(time.monotonic() - t0, 1))
print("done")
`);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
sim.setPower('battery');
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
check(/devices 3/.test(out), 'on battery usb_hid.devices is still the default three', out);
const m = out.match(/battery: USB busy ([\d.]+)/);
check(!!m && +m[1] >= 1.9 && +m[1] < 3, `a report on battery: OSError "USB busy" after CircuitPython's 2-second wait (${m ? m[1] : '?'} s)`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
