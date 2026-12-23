// floppyio on a board that has it, with a PC 1.44 MB floppy drive (js/devices/floppy_drive.mjs, its tracks encoded from
// the IBM format by js/devices/mfm_track.mjs) on the pins adafruit_floppy drives, and the library from the bundle used
// as a program would, on a FAT12 1.44 MB disk (a DOS boot sector, as autodetection needs): it finds 2 heads, 18
// sectors, 80 tracks; the boot sector and sectors on track 0 and on
// cylinder 5, head 1 read through CircuitPython's mfm_readinto match the image byte for byte (the head stepped, the side
// switched); a sector with a spoiled CRC: the library's OSError; deselected, floppyio.flux_readinto times out with
// CircuitPython's message; floppyio.samplerate the chip's (RP2 24000000, SAMD 14666667), and on SAMD the shared
// loop's debug line on each flux read (a CircuitPython bug, in 10.3.2 and 11.0.1), on RP2 none.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/floppyio/test_floppyio.mjs [board]   (from ports/wasm, the board built;
//   the Pico 2 W by default)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';
import { FloppyDrive } from '../../js/devices/floppy_drive.mjs';
import { HD } from '../../js/devices/mfm_track.mjs';

const BUNDLE = process.env.CPWASM_BUNDLE_LIB;
if (!BUNDLE) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder: adafruit_floppy, adafruit_ticks)'); process.exit(0); }
const BOARD = process.argv[2] || 'raspberry_pi_pico2_w';
// The pins: GP2.. on the RP2 boards; on the PyPortal (SAMD51) port pins by number (PA/PB: port * 32 + pin).
const PINS = BOARD.startsWith('adafruit_pyportal')
    // (not the display's data and control lines, PA16-23 and PB04-09, which it holds: A0, D3, D4, the touch and light
    // sensor lines, I2C, the speaker's enable)
    ? { names: ['PA02', 'PA04', 'PA05', 'PA06', 'PA07', 'PB00', 'PB01', 'PB02', 'PB03', 'PB08', 'PA27'], nums: [2, 4, 5, 6, 7, 32, 33, 34, 35, 40, 27] }
    : { names: ['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9', 'GP10', 'GP11', 'GP12'], nums: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] };
const ROLES = ['density', 'index', 'select', 'motor', 'direction', 'step', 'track0', 'protect', 'rddata', 'side', 'ready'];
const pin = Object.fromEntries(ROLES.map((r, i) => [r, PINS.nums[i]]));
const pyPin = Object.fromEntries(ROLES.map((r, i) => [r, BOARD.startsWith('adafruit_pyportal') ? `microcontroller.pin.${PINS.names[i]}` : `board.${PINS.names[i]}`]));
const samd = BOARD.startsWith('adafruit_pyportal');

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const byte = (c, h, r, i) => (c * 31 + h * 17 + r * 7 + i) & 0xff;
const image = new Uint8Array(HD.cylinders * HD.heads * HD.sectors * HD.size);
for (let c = 0; c < HD.cylinders; c++) for (let h = 0; h < HD.heads; h++) for (let r = 1; r <= HD.sectors; r++) {
    const at = ((c * HD.heads + h) * HD.sectors + (r - 1)) * HD.size;
    for (let i = 0; i < HD.size; i++) image[at + i] = byte(c, h, r, i);
}
// A FAT12 1.44 MB boot sector (DOS 2.0 BPB): adafruit_floppy's autodetection reads track 0 side 0 sector 1 and needs the
// 55 AA signature and the BPB's sectors a track (0x18), heads (0x1A) and total sectors (0x13), as a DOS disk has them.
const bpb = [[0, [0xeb, 0x3c, 0x90]], [3, [...'MSDOS5.0'].map((c) => c.charCodeAt(0))], [0x0b, [0x00, 0x02]], [0x0d, [1]], [0x0e, [1, 0]],
    [0x10, [2]], [0x11, [0xe0, 0x00]], [0x13, [0x40, 0x0b]], [0x15, [0xf0]], [0x16, [9, 0]], [0x18, [18, 0]], [0x1a, [2, 0]], [510, [0x55, 0xaa]]];
for (const [at, bytes] of bpb) image.set(bytes, at);
const drive = tempDir('floppyio-');
mkdirSync(path.join(drive, 'lib'));
for (const lib of ['adafruit_floppy.py', 'adafruit_ticks.py']) copyFileSync(path.join(BUNDLE, lib), path.join(drive, 'lib', lib));
writeFileSync(path.join(drive, 'code.py'), `import board, microcontroller, floppyio, adafruit_floppy
print("rate", floppyio.samplerate)
f = adafruit_floppy.Floppy(${ROLES.map((r) => `${r}pin=${pyPin[r]}`).join(', ')})
dev = adafruit_floppy.FloppyBlockDevice(f, keep_selected=True)
print("format", dev.heads, dev.sectors, dev.tracks)
buf = bytearray(512)
def same(block):
    dev.readblocks(block, buf)
    c, rest = divmod(block, 36)
    h, s = divmod(rest, 18)
    r = s + 1
    return all(buf[i] == (c * 31 + h * 17 + r * 7 + i) & 0xff for i in range(512))
dev.readblocks(0, buf)
print("boot", buf[510] == 0x55 and buf[511] == 0xAA and buf[0x18] == 18 and buf[0x1A] == 2 and buf[0x13] | buf[0x14] << 8 == 2880)
print("block 0/0/2", same(1))
print("block 5/1/2", same((5 * 2 + 1) * 18 + 1))
try:
    dev.readblocks((5 * 2 + 1) * 18 + 2, buf)
    print("bad: read")
except OSError as e:
    print("bad:", e)
f.spin = False
f.selected = False
try:
    floppyio.flux_readinto(bytearray(64), f._rddata, f._index, index_wait=0.3)
    print("timeout: none")
except RuntimeError as e:
    print("timeout:", e)
print("done")
`);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
const fd = sim.bus.addPinDevice(new FloppyDrive(pin, { image, badCrc: ['5,1,3'] }));
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 120000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
const debug = (out.match(/common_hal_floppyio_flux_readinto in \.\.\/\.\.\/shared-module\/floppyio\/__init__\.c/g) || []).length;
check(!/Traceback/.test(out), 'the program runs without an error', out);
check(new RegExp(`rate ${samd ? 14666667 : 24000000}\\b`).test(out), `floppyio.samplerate is the chip's: ${samd ? 'SAMD 14666667' : 'RP2 24000000'}`, out);
check(/format 2 18 80/.test(out), 'FloppyBlockDevice\'s autodetection: 2 heads, 18 sectors, 80 tracks (from track 0\'s flux, through mfm_readinto)', out);
check(/boot True/.test(out), 'track 0, side 0, sector 1: the boot sector read back, its signature and BPB as written', out);
check(/block 0\/0\/2 True/.test(out), 'track 0, side 0, sector 2 reads back as the image\'s', out);
check(/block 5\/1\/2 True/.test(out) && fd.cylinder === 5, `cylinder 5, head 1, sector 2 reads back as the image's (the head stepped to ${fd.cylinder}, the side switched)`, out);
check(/bad: Failed to read sector 5\/1\/2/.test(out), 'the sector with a spoiled CRC: the library\'s OSError (mfm_readinto marked it invalid)', out);
check(/timeout: timeout waiting for index pulse/.test(out), 'deselected and stopped: flux_readinto times out with CircuitPython\'s "timeout waiting for index pulse"', out);
check(samd ? debug > 0 : debug === 0, samd ? `SAMD: the shared loop's debug line on each flux read (${debug} lines; a CircuitPython bug, in 10.3.2 and 11.0.1)` : 'RP2: no debug line (its own flux_readinto)', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
