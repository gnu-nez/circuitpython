// _eve (Bridgetek EVE graphics chips): CircuitPython's binding and shared module, which encode display-list commands and
// hand the bytes to a registered object's write().  The words a program's commands produce, against the encodings in
// James Bowman's gd2-lib (GD2.cpp's GDClass methods, GD2.h's VERTEX2II; BSD; jamesbowman/gd2-lib master, fetched
// 2026-11-23), with CircuitPython's documented units applied (Vertex2f in pixels at the default vertex format, 1/16 px;
// PointSize a diameter and LineWidth a width in pixels, EVE's 1/16 px radius and half-width: x 8); little-endian words.
//   node sim_tests/_eve/test_eve.mjs [board]        (from ports/wasm, the board built; the Pico 2 W by default)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BOARD = process.argv[2] || 'raspberry_pi_pico2_w';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
// gd2-lib's encodings (GD2.cpp), as unsigned 32-bit words.
const u = (n) => n >>> 0;
const gd2 = {
    ClearColorRGB: (r, g, b) => u((2 << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)),
    ColorRGB: (r, g, b) => u((4 << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)),
    ColorA: (a) => u((16 << 24) | (a & 255)),
    Clear: (c, s, t) => u((38 << 24) | ((c << 2) | (s << 1) | t)),
    Begin: (prim) => u((31 << 24) | prim),
    Vertex2f: (x, y) => u((1 << 30) | ((x & 32767) << 15) | (y & 32767)),
    Vertex2ii: (x, y, h, c) => u((2 << 30) | ((x & 511) << 21) | ((y & 511) << 12) | ((h & 31) << 7) | (c & 127)),
    PointSize: (s) => u((13 << 24) | (s & 8191)),
    LineWidth: (w) => u((14 << 24) | (w & 4095)),
    End: () => u(33 << 24),
    Display: () => u(0),
};
const cases = [
    ['ClearColorRGB(10, 20, 30)', gd2.ClearColorRGB(10, 20, 30)],
    ['Clear(1, 1, 1)', gd2.Clear(1, 1, 1)],
    ['Clear(1, 0, 1)', gd2.Clear(1, 0, 1)],
    ['ColorRGB(255, 128, 0)', gd2.ColorRGB(255, 128, 0)],
    ['ColorA(128)', gd2.ColorA(128)],
    ['PointSize(4)', gd2.PointSize(8 * 4)],
    ['LineWidth(3)', gd2.LineWidth(8 * 3)],
    ['Begin(2)', gd2.Begin(2)],
    ['Vertex2f(10.5, 20.25)', gd2.Vertex2f(Math.trunc(16 * 10.5), Math.trunc(16 * 20.25))],
    ['Vertex2ii(100, 200, 3, 4)', gd2.Vertex2ii(100, 200, 3, 4)],
    ['End()', gd2.End()],
    ['Display()', gd2.Display()],
];
const drive = tempDir('eve-');
writeFileSync(path.join(drive, 'code.py'), `import _eve
class Sink:
    def __init__(self):
        self.data = bytearray()
    def write(self, b):
        self.data.extend(b)
sink = Sink()
e = _eve._EVE()
e.register(sink)
${cases.map(([call]) => `e.${call}`).join('\n')}
e.flush()
print("words", " ".join("%08x" % int.from_bytes(sink.data[i:i + 4], "little") for i in range(0, len(sink.data), 4)))
print("done")
`);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 15000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
const words = (out.match(/words ([0-9a-f ]+)/) || [, ''])[1].trim().split(/\s+/).filter(Boolean).map((h) => parseInt(h, 16) >>> 0);
check(words.length === cases.length, `one word per command, flushed to the registered write() (${words.length} of ${cases.length})`, out);
cases.forEach(([call, want], i) => check(words[i] === want, `${call}: 0x${(words[i] ?? 0).toString(16).padStart(8, '0')} (gd2-lib: 0x${want.toString(16).padStart(8, '0')})`, out));
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
