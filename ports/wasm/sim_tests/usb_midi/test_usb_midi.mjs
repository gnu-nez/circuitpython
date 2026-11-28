// usb_midi on a board (the Pico 2 W by default): CircuitPython's binding and shared module over port/usb_midi_sim.c
// (TinyUSB's own stream functions) and the shared device layer, with the bundle's adafruit_midi as guide programs use
// it, the host computer played by the test (bus.usbMidiHost()): usb_midi.ports CircuitPython's PortIn and PortOut;
// enable() in code.py refused; NoteOn, ControlChange, PitchBend, NoteOff decoded by the host as those messages; a
// message written a byte at a time arriving whole (TinyUSB's packetising); SysEx across packets; the host's NoteOn and
// NoteOff received by midi.receive() (the old stand-in could never receive).
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/usb_midi/test_usb_midi.mjs [board]     (from ports/wasm, the board built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BUNDLE = process.env.CPWASM_BUNDLE_LIB;
if (!BUNDLE) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder: adafruit_midi)'); process.exit(0); }
const BOARD = process.argv[2] || 'raspberry_pi_pico2_w';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = tempDir('usb-midi-');
mkdirSync(path.join(drive, 'lib'));
cpSync(path.join(BUNDLE, 'adafruit_midi'), path.join(drive, 'lib', 'adafruit_midi'), { recursive: true });
writeFileSync(path.join(drive, 'code.py'), `import time, usb_midi, adafruit_midi
from adafruit_midi.note_on import NoteOn
from adafruit_midi.note_off import NoteOff
from adafruit_midi.control_change import ControlChange
from adafruit_midi.pitch_bend import PitchBend
print("ports", [type(p).__name__ for p in usb_midi.ports])
try:
    usb_midi.enable()
except RuntimeError as e:
    print("enable:", e)
midi = adafruit_midi.MIDI(midi_in=usb_midi.ports[0], midi_out=usb_midi.ports[1], out_channel=0)
midi.send(NoteOn(60, 100))
midi.send(ControlChange(7, 64))
midi.send(PitchBend(8292))
midi.send(NoteOff(60, 0))
for b in (0x91, 64, 90):
    usb_midi.ports[1].write(bytes([b]))
usb_midi.ports[1].write(bytes([0xF0, 0x7D, 1, 2, 3, 4, 0xF7]))
print("waiting")
t0 = time.monotonic()
got = []
while time.monotonic() - t0 < 5 and len(got) < 2:
    m = midi.receive()
    if m is not None:
        got.append(m)
for m in got:
    print("recv", type(m).__name__, m.note, m.velocity)
print("done")
`);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
const host = sim.bus.usbMidiHost();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 30000, until: () => /waiting|Error:/.test(sim.readConsole({ all: true })) });
host.send([0x90, 67, 80, 0x80, 67, 0]);
await sim.waitFor({ timeoutMs: 15000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
const msgs = host.messages().map((m) => m.map((b) => b.toString(16).padStart(2, '0')).join(' '));
sim.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
check(/ports \['PortIn', 'PortOut'\]/.test(out), "usb_midi.ports: CircuitPython's PortIn and PortOut", out);
check(/enable: Cannot change USB devices now/.test(out), 'usb_midi.enable() in code.py: "Cannot change USB devices now"', out);
const want = ['90 3c 64', 'b0 07 40', 'e0 64 40', '80 3c 00'];
check(want.every((w, i) => msgs[i] === w), `adafruit_midi's NoteOn, ControlChange, PitchBend, NoteOff decoded by the host: ${msgs.slice(0, 4).join(' | ')}`, out);
check(msgs[4] === '91 40 5a', `a NoteOn written a byte at a time arrives whole: ${msgs[4]}`, out);
check(msgs[5] === 'f0 7d 01 02 03 04 f7', `SysEx across packets arrives intact: ${msgs[5]}`, out);
check(/recv NoteOn 67 80/.test(out) && /recv NoteOff 67 0/.test(out), "the host's NoteOn and NoteOff received by midi.receive()", out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
