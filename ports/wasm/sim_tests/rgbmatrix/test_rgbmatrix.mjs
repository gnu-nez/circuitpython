// rgbmatrix (CircuitPython's own binding and shared module over Protomatter's real core, the simulator's architecture
// layer, the port's timer hooks) on a Pico 2 W with a HUB75 panel part (js/devices/hub75.mjs): CircuitPython's own
// check (a wrong RGB pin count); a 64x32 matrix at 4 bits shown through framebufferio, a red square's edges exact;
// brightness 0 (CircuitPython's pause: Protomatter stopped), the panel dark; brightness 1, lit again.  Read while the
// program runs; the program must run without an error (its stage waits stop at one, so it's checked).  RGBMatrix's
// binding has deinit, brightness, refresh, width and height, no more.
//   node sim_tests/rgbmatrix/test_rgbmatrix.mjs        (from ports/wasm, the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('rgbmatrix-');
await writeFile(path.join(drive, 'code.py'), `import board, displayio, framebufferio, rgbmatrix, time
displayio.release_displays()
P = lambda *n: [getattr(board, "GP%d" % i) for i in n]
try:
    rgbmatrix.RGBMatrix(width=64, bit_depth=4, rgb_pins=P(0, 1, 2, 3, 4), addr_pins=P(6, 7, 8, 9), clock_pin=board.GP10, latch_pin=board.GP11, output_enable_pin=board.GP12)
except ValueError as e:
    print("pins:", e)
displayio.release_displays()
m = rgbmatrix.RGBMatrix(width=64, bit_depth=4, rgb_pins=P(0, 1, 2, 3, 4, 5), addr_pins=P(6, 7, 8, 9), clock_pin=board.GP10, latch_pin=board.GP11, output_enable_pin=board.GP12)
print("matrix", m.width, m.height)
display = framebufferio.FramebufferDisplay(m, auto_refresh=False)
bmp = displayio.Bitmap(64, 32, 2)
pal = displayio.Palette(2)
pal[0] = 0x000000
pal[1] = 0xFF0000
for x in range(10, 20):
    for y in range(5, 15):
        bmp[x, y] = 1
g = displayio.Group()
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
display.root_group = g
display.refresh()
print("A")
time.sleep(1)
m.brightness = 0
print("B", m.brightness)
time.sleep(1)
m.brightness = 1
print("C", m.brightness)
time.sleep(3)
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'matrix', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'panel', type: 'hub75', pins: {}, options: { size: '64x32' } }] } });
await sim.start();
sim.runFile('/code.py');
const p = sim.devices.custom.panel;
const stage = async (mark) => {
    await sim.waitFor({ timeoutMs: 15000, until: () => new RegExp(`(^|\\n)${mark}[ \\r\\n]|Error:`).test(sim.readConsole({ all: true })) });
    await sim.waitFor({ timeoutMs: 500, minMs: 400, until: () => false });
    return { lit: p.lit, px: (x, y) => JSON.stringify(p.pixel(x, y)) };
};
const a = await stage('A');
const edges = [a.px(15, 10), a.px(10, 5), a.px(19, 14), a.px(9, 5), a.px(20, 5), a.px(10, 15)];
const b = await stage('B');
const dark = [b.lit, b.px(15, 10)];
const c = await stage('C');
const again = [c.lit, c.px(15, 10)];
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback|Error:/.test(out.replace(/pins: [^\n]*/, '')), 'the program runs without an error', out);
check(/pins: Must use a multiple of 6 rgb pins, not 5/.test(out), 'five RGB pins: CircuitPython\'s own "Must use a multiple of 6 rgb pins, not 5"', out);
check(/matrix 64 32/.test(out) && a.lit && edges.slice(0, 3).every((v) => v === '[255,0,0]') && edges.slice(3).every((v) => v === '[0,0,0]'),
    `64x32 at 4 bits through framebufferio: a red square, inside and corners red, one pixel beyond black (${edges.join(' ')})`, out);
check(dark[0] === false && dark[1] === '[0,0,0]', `brightness 0 (paused): the panel dark, Protomatter stopped (${dark.join(' ')})`, out);
check(again[0] === true && again[1] === '[255,0,0]', `brightness 1: lit again (${again.join(' ')})`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
