// usb_host and usb.core (CircuitPython's own bindings and shared code over the simulator's TinyUSB host layer,
// port/usb_host_sim.c) on a Pico 2 W with a USB keyboard part (js/devices/usb_devices.mjs), as the Metro ESP32-P4's
// USB host guides use them (usb.core.find, the strings, adafruit_usb_host_descriptors' configuration descriptor,
// set_configuration, read): the RP2's Port rules and messages; a read with no key pressed timing out
// (usb.core.USBTimeoutError, a NAKed endpoint); typed keys arriving as boot-keyboard reports (typed during a
// time.sleep, which pauses on every host); where the host can suspend (JSPI), a key typed while a read waits in C
// arriving in that read (port/vm_abort.c: the wait gives the host its frames).
//   node sim_tests/usb_host/test_usb_host.mjs        (from ports/wasm, the Pico 2 W built; CPWASM_BUNDLE_LIB)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
const drive = tempDir('usbhost-');
for (const l of ['adafruit_usb_host_descriptors.mpy', 'adafruit_usb_host_descriptors.py']) { try { cpSync(path.join(lib, l), path.join(drive, 'lib', l)); } catch {} }
writeFileSync(path.join(drive, 'code.py'), `import array, time, board, usb.core, usb_host
import adafruit_usb_host_descriptors as descriptors
try:
    usb_host.Port(board.GP26, board.GP28)
except ValueError as e:
    print("pins:", e)
port = usb_host.Port(board.GP26, board.GP27)
print("same", usb_host.Port(board.GP26, board.GP27) is port)
try:
    usb_host.Port(board.GP20, board.GP21)
except RuntimeError as e:
    print("other:", e)
time.sleep(0.5)
devices = list(usb.core.find(find_all=True))
print("count", len(devices))
k = devices[0]
print("ids", hex(k.idVendor), hex(k.idProduct), k.manufacturer, k.product, k.serial_number)
config = descriptors.get_configuration_descriptor(k, 0)
print("config", len(config), config[1], config[9 + 5], config[9 + 6], config[9 + 7])
k.set_configuration()
print("kernel", k.is_kernel_driver_active(0))
k.detach_kernel_driver(0)
print("detached", k.is_kernel_driver_active(0))
buf = array.array("B", [0] * 8)
try:
    k.read(0x81, buf, timeout=100)
except usb.core.USBTimeoutError:
    print("timeout, no key yet")
print("ready")
time.sleep(1)
got = []
while len(got) < 4:
    try:
        n = k.read(0x81, buf, timeout=2000)
        got.append(bytes(buf[:n]))
    except usb.core.USBTimeoutError:
        break
print("reports", [list(r) for r in got])
print("done")
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'usb', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'kbd', type: 'usb_keyboard', pins: {} }] } });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)ready[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
sim.devices.custom.kbd.type('hi');
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
// CircuitPython's USB keyboard workflow (supervisor/shared/usb/host_keyboard.c), on with usb_host as on a board: with
// nothing detached, the keyboard types into the console (input()).
const drive2 = tempDir('usbhost-');
writeFileSync(path.join(drive2, 'code.py'), `import board, usb_host
port = usb_host.Port(board.GP26, board.GP27)
print("typing")
s = input()
print("typed", repr(s))
print("done")
`);
const sim2 = new Simulator({ board: 'raspberry_pi_pico2_w', drive: drive2, custom: { format: 'cpwasm-custom-board/1', name: 'usb', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'kbd', type: 'usb_keyboard', pins: {} }] } });
await sim2.start();
sim2.runFile('/code.py');
await sim2.waitFor({ timeoutMs: 20000, until: () => /(^|\n)typing[\r\n]|Error:/.test(sim2.readConsole({ all: true })) });
sim2.devices.custom.kbd.type('Hello 42\n');
await sim2.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim2.readConsole({ all: true })) });
const out2 = sim2.readConsole({ all: true });
sim2.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
check(/pins: Invalid pins/.test(out), 'D+ and D- not adjacent: the RP2\'s invalid pins', out);
check(/same True/.test(out) && /other: usb_host in use/.test(out), 'one Port: the same pins return it, others "usb_host in use"', out);
check(/count 1/.test(out) && /ids 0x239a 0x8100 Simulated USB Keyboard 0001/.test(out), 'usb.core.find finds the keyboard: its IDs and strings', out);
check(/config 34 2 3 1 1/.test(out), 'its configuration descriptor through adafruit_usb_host_descriptors: a HID boot keyboard interface (3, 1, 1)', out);
check(/kernel True/.test(out) && /detached False/.test(out), 'the keyboard workflow had it (is_kernel_driver_active), detach_kernel_driver gives it to the program, as the guides do', out);
check(/timeout, no key yet/.test(out), 'a read with no key pressed: usb.core.USBTimeoutError (the endpoint NAKs)', out);
check(/reports \[\[0, 0, 11, 0, 0, 0, 0, 0\], \[0, 0, 0, 0, 0, 0, 0, 0\], \[0, 0, 12, 0, 0, 0, 0, 0\], \[0, 0, 0, 0, 0, 0, 0, 0\]\]/.test(out),
    '"hi" typed: boot-keyboard reports (h 11, i 12, each released)', out);
check(!/Traceback/.test(out2) && /typed 'Hello 42'/.test(out2), 'not detached, the keyboard types into the console: input() gets "Hello 42" (CircuitPython\'s USB keyboard workflow)', out2);
// A key typed while a read waits in C: only a host that can suspend the whole stack (JSPI) gets a turn then.
if (typeof WebAssembly.Suspending === 'function') {
    const drive3 = tempDir('usbhost-');
    writeFileSync(path.join(drive3, 'code.py'), `import array, board, usb.core, usb_host
port = usb_host.Port(board.GP26, board.GP27)
k = list(usb.core.find(find_all=True))[0]
k.set_configuration()
k.detach_kernel_driver(0)
buf = array.array("B", [0] * 8)
print("waiting")
try:
    n = k.read(0x81, buf, timeout=5000)
    print("got", list(buf[:n]))
except usb.core.USBTimeoutError:
    print("timed out")
print("done")
`);
    const sim3 = new Simulator({ board: 'raspberry_pi_pico2_w', drive: drive3, custom: { format: 'cpwasm-custom-board/1', name: 'usb', base: 'raspberry_pi_pico2_w',
        parts: [{ id: 'kbd', type: 'usb_keyboard', pins: {} }] } });
    await sim3.start();
    sim3.runFile('/code.py');
    await sim3.waitFor({ timeoutMs: 20000, until: () => /(^|\n)waiting[\r\n]|Error:/.test(sim3.readConsole({ all: true })) });
    await sim3.waitFor({ timeoutMs: 800, minMs: 500, until: () => false });
    sim3.devices.custom.kbd.type('a');
    await sim3.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim3.readConsole({ all: true })) });
    const out3 = sim3.readConsole({ all: true });
    sim3.close();
    check(/got \[0, 0, 4, 0, 0, 0, 0, 0\]/.test(out3), 'JSPI: a key typed while a read waits in C arrives in that read (the wait gives the host its frames)', out3);
} else {
    console.log('SKIP a key typed while a read waits in C: this host can\'t suspend (no JSPI), so it busy-waits, as time.sleep does in C');
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
