// usb_midi's default on the MagTag, as the real board: its ESP32-S2 has fewer than 8 USB endpoint pairs, so
// CircuitPython's CIRCUITPY_USB_MIDI_ENABLED_DEFAULT is 0 there (py/circuitpy_mpconfig.mk): with no boot.py,
// usb_midi.ports is empty.  boot.py's usb_midi.enable() alone needs 6 IN endpoints of its 5 (counted as usb_desc.c
// counts them: the control endpoint 1, the console's CDC 2, the drive 1, HID 1, MIDI 1): safe mode,
// USB_TOO_MANY_ENDPOINTS, as on the board (the reason MIDI is off by default there); with usb_hid.disable() too, 5 of
// 5: the host enumerates MIDI and both ports work.  (Before simulated safe mode, 2026-12-01, this test had
// usb_midi.enable() alone working; not checked on hardware: the user's MagTag to confirm.)
//   node sim_tests/usb_midi/test_usb_midi_boot.mjs [board]     (from ports/wasm; the MagTag by default)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BOARD = process.argv[2] || 'adafruit_magtag_2.9_grayscale';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const code = `import usb_midi
print("ports", len(usb_midi.ports))
if usb_midi.ports:
    usb_midi.ports[1].write(bytes([0x90, 60, 100]))
print("done")
`;
async function run(boot) {
    const drive = tempDir('usb-midi-boot-');
    writeFileSync(path.join(drive, 'code.py'), code);
    if (boot) writeFileSync(path.join(drive, 'boot.py'), boot);
    const sim = new Simulator({ board: BOARD, drive });
    await sim.start();
    const host = sim.bus.usbMidiHost();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:|safe mode because/.test(sim.readConsole({ all: true })) });
    await sim.waitFor({ timeoutMs: 300, until: () => false }).catch(() => {});
    const out = sim.readConsole({ all: true });
    const msgs = host.messages().map((m) => m.map((b) => b.toString(16).padStart(2, '0')).join(' '));
    sim.close();
    return { out, msgs };
}
const a = await run(null);
check(!/Traceback/.test(a.out) && /ports 0/.test(a.out), 'no boot.py: usb_midi.ports empty (MIDI off by default on the ESP32-S2, as the real MagTag)', a.out);
const alone = await run('import usb_midi\nusb_midi.enable()\n');
check(/USB devices need more endpoints than are available\./.test(alone.out), "boot.py's usb_midi.enable() alone: 6 IN endpoints of 5, safe mode (USB_TOO_MANY_ENDPOINTS)", alone.out);
const b = await run('import usb_hid, usb_midi\nusb_hid.disable()\nusb_midi.enable()\n');
check(!/Traceback/.test(b.out) && /ports 2/.test(b.out), "boot.py's usb_midi.enable() with usb_hid.disable(): 5 of 5, both ports", b.out);
check(b.msgs[0] === '90 3c 64', `then a NoteOn reaches the host: ${b.msgs[0] || 'nothing'}`, b.out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
