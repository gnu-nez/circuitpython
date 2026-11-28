// usb_hid on a board (the Pico 2 W by default): CircuitPython's binding and shared module over port/usb_hid_sim.c and
// the shared device layer, with the bundle's adafruit_hid as guide programs use it, the host computer played by the test
// (bus.usbHidHost()): usb_hid.devices the default keyboard, mouse and consumer control; enable() in code.py: "Cannot
// change USB devices now"; KeyboardLayoutUS.write("Hello, World!") decoded by the host as that text; a 3-byte keyboard
// report: "report length must be 8"; a mouse move and click and a volume-up reach the host as their reports; the host's
// Caps Lock (an output report) seen by Keyboard.led_on (the old stand-in could never receive one).
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/usb_hid/test_usb_hid.mjs [board]     (from ports/wasm, the board built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BUNDLE = process.env.CPWASM_BUNDLE_LIB;
if (!BUNDLE) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder: adafruit_hid)'); process.exit(0); }
const BOARD = process.argv[2] || 'raspberry_pi_pico2_w';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = tempDir('usb-hid-');
mkdirSync(path.join(drive, 'lib'));
cpSync(path.join(BUNDLE, 'adafruit_hid'), path.join(drive, 'lib', 'adafruit_hid'), { recursive: true });
writeFileSync(path.join(drive, 'code.py'), `import time, usb_hid
from adafruit_hid.keyboard import Keyboard
from adafruit_hid.keyboard_layout_us import KeyboardLayoutUS
from adafruit_hid.mouse import Mouse
from adafruit_hid.consumer_control import ConsumerControl
from adafruit_hid.consumer_control_code import ConsumerControlCode
print("devices", [(d.usage_page, d.usage) for d in usb_hid.devices])
try:
    usb_hid.enable((usb_hid.Device.KEYBOARD,))
except RuntimeError as e:
    print("enable:", e)
kbd = Keyboard(usb_hid.devices)
KeyboardLayoutUS(kbd).write("Hello, World!")
print("typed")
try:
    kbd._keyboard_device.send_report(b"\\x00\\x00\\x00")
except ValueError as e:
    print("length:", e)
mouse = Mouse(usb_hid.devices)
mouse.move(x=10, y=-5)
mouse.click(Mouse.LEFT_BUTTON)
ConsumerControl(usb_hid.devices).send(ConsumerControlCode.VOLUME_INCREMENT)
print("waiting led")
t0 = time.monotonic()
while not kbd.led_on(Keyboard.LED_CAPS_LOCK) and time.monotonic() - t0 < 5:
    time.sleep(0.05)
print("caps", kbd.led_on(Keyboard.LED_CAPS_LOCK))
print("done")
`);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
const host = sim.bus.usbHidHost();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 30000, until: () => /waiting led|Error:/.test(sim.readConsole({ all: true })) });
host.output(0, 1, [0x02]);                     // the host's Caps Lock: report 1, bit 1
await sim.waitFor({ timeoutMs: 15000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
const reps = host.reports();
sim.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
check(/devices \[\(1, 6\), \(1, 2\), \(12, 1\)\]/.test(out), 'usb_hid.devices: the default keyboard (1, 6), mouse (1, 2), consumer control (12, 1)', out);
check(/enable: Cannot change USB devices now/.test(out), 'usb_hid.enable() in code.py: "Cannot change USB devices now"', out);
const text = host.text(1);
check(text === 'Hello, World!', `KeyboardLayoutUS.write("Hello, World!") decoded by the host: ${JSON.stringify(text)}`, out);
check(/length: report length must be 8/.test(out), 'a 3-byte keyboard report: "report length must be 8" (CircuitPython\'s check)', out);
const m = reps.find((r) => r.reportId === 2 && r.bytes[1] === 10 && ((r.bytes[2] << 24) >> 24) === -5);
const click = reps.find((r) => r.reportId === 2 && (r.bytes[0] & 1));
check(!!m && !!click, `the mouse: a move (10, -5) and a left click reach the host (${reps.filter((r) => r.reportId === 2).length} reports)`, out);
const cc = reps.find((r) => r.reportId === 3 && (r.bytes[0] | (r.bytes[1] << 8)) === 0xe9);
check(!!cc, 'the consumer control: VOLUME_INCREMENT (0xE9) reaches the host', out);
check(/caps True/.test(out), 'the host\'s Caps Lock (an output report) seen by Keyboard.led_on(LED_CAPS_LOCK)', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
