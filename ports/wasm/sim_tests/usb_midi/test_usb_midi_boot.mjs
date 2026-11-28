// usb_midi's default on the MagTag, as the real board: its ESP32-S2 has fewer than 8 USB endpoint pairs, so
// CircuitPython's CIRCUITPY_USB_MIDI_ENABLED_DEFAULT is 0 there (py/circuitpy_mpconfig.mk): with no boot.py,
// usb_midi.ports is empty; with boot.py calling usb_midi.enable(), the host enumerates MIDI and both ports work.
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
async function run(withBoot) {
    const drive = tempDir('usb-midi-boot-');
    writeFileSync(path.join(drive, 'code.py'), code);
    if (withBoot) writeFileSync(path.join(drive, 'boot.py'), 'import usb_midi\nusb_midi.enable()\n');
    const sim = new Simulator({ board: BOARD, drive });
    await sim.start();
    const host = sim.bus.usbMidiHost();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
    await sim.waitFor({ timeoutMs: 300, until: () => false }).catch(() => {});
    const out = sim.readConsole({ all: true });
    const msgs = host.messages().map((m) => m.map((b) => b.toString(16).padStart(2, '0')).join(' '));
    sim.close();
    return { out, msgs };
}
const a = await run(false);
check(!/Traceback/.test(a.out) && /ports 0/.test(a.out), 'no boot.py: usb_midi.ports empty (MIDI off by default on the ESP32-S2, as the real MagTag)', a.out);
const b = await run(true);
check(!/Traceback/.test(b.out) && /ports 2/.test(b.out), "boot.py's usb_midi.enable(): both ports", b.out);
check(b.msgs[0] === '90 3c 64', `then a NoteOn reaches the host: ${b.msgs[0] || 'nothing'}`, b.out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
