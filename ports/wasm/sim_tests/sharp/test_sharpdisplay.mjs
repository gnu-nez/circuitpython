// sharpdisplay (CircuitPython's own binding and shared module) on a Pico 2 W with a Sharp Memory LCD part
// (js/devices/sharp_memory.mjs), shown through framebufferio, over three refreshes in one run: a black square on white
// (its edges exact), a small change (only the changed rows sent, as CircuitPython sends dirty rows), the palette swapped
// (the whole picture inverted); VCOM toggling at each refresh, as the panel needs.  Read while the program runs: when
// code.py ends CircuitPython shows its terminal on the display, as a board does.
//   node sim_tests/sharp/test_sharpdisplay.mjs        (from ports/wasm, the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('sharp-');
await writeFile(path.join(drive, 'code.py'), `import board, busio, displayio, framebufferio, sharpdisplay, time
displayio.release_displays()
spi = busio.SPI(board.GP18, MOSI=board.GP19)
fb = sharpdisplay.SharpMemoryFramebuffer(spi, board.GP17, 144, 168)
display = framebufferio.FramebufferDisplay(fb, auto_refresh=False)
bmp = displayio.Bitmap(144, 168, 2)
pal = displayio.Palette(2)
pal[0] = 0xFFFFFF
pal[1] = 0x000000
for x in range(10, 30):
    for y in range(20, 40):
        bmp[x, y] = 1
g = displayio.Group()
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
display.root_group = g
display.refresh()
print("A")
time.sleep(1)
for x in range(60, 70):
    for y in range(50, 55):
        bmp[x, y] = 1
display.refresh()
print("B")
time.sleep(1)
pal[0] = 0x000000
pal[1] = 0xFFFFFF
display.refresh()
print("C")
time.sleep(5)
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'sharp', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'lcd', type: 'sharp_memory', pins: { cs: 'GP17' }, options: { size: '144x168' } }] } });
await sim.start();
sim.runFile('/code.py');
const d = sim.devices.custom.lcd;
const vcoms = [];
const stage = async (mark) => {
    // (A mark may be the program's first output: nothing before it.)
    await sim.waitFor({ timeoutMs: 15000, until: () => new RegExp(`(^|\\n)${mark}\\r?\\n|Error:`).test(sim.readConsole({ all: true })) });
    await sim.waitFor({ timeoutMs: 400, minMs: 300, until: () => false });
    vcoms.push(d.vcom);
    return { rows: d.rowsWritten, updates: d.updates, at: (x, y) => d.pixel(x, y) };
};
const a = await stage('A');
const edgesA = [a.at(15, 25), a.at(10, 20), a.at(29, 39), a.at(9, 20), a.at(30, 20), a.at(10, 19), a.at(10, 40), a.at(100, 100)].join('');
const rowsA = a.rows;
const b = await stage('B');
const patch = [b.at(60, 50), b.at(69, 54), b.at(70, 52), b.at(65, 55)].join('');
const rowsB = b.rows - rowsA;
const c = await stage('C');
const edgesC = [c.at(15, 25), c.at(10, 20), c.at(29, 39), c.at(9, 20), c.at(30, 20), c.at(10, 19), c.at(10, 40), c.at(100, 100)].join('');
const out = sim.readConsole({ all: true });
sim.close();
check(!/Error/.test(out) && edgesA === '00011111', `a black 20x20 square at (10,20) on white: inside and corners black, one pixel beyond each side white (${edgesA})`, out);
check(patch === '0011' && rowsB === 5, `a 10x5 change: those pixels black, only the 5 changed rows sent (${patch}; ${rowsB} rows)`, out);
check(edgesC === '11100000', `the palette swapped: the whole picture inverted (${edgesC})`, out);
check(vcoms.length === 3 && vcoms[0] !== vcoms[1] && vcoms[1] !== vcoms[2], `VCOM toggles at each refresh (${vcoms.join(', ')})`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
