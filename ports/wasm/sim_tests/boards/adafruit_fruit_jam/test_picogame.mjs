// picogame on the Fruit Jam, as its firmware builds it (CIRCUITPY_PICOGAME_FRAMEBUFFER, CIRCUITPY_PICOGAME3D): a
// picogame.Framebuffer over picodvi's scanout buffer, which a Scene composites straight into (no strip buffers);
// picogame3d in float (the RP2350 has an FPU); the picogame_maze demo (picogame-libs' raycaster, 320x240 RGB565)
// drawn on the DVI monitor and steered with the board's buttons; real polygon 3D (picogame3d.project into a
// pg.Triangles layer) at 640x480 RGB332; picogame.invert on a Framebuffer.
//   node sim_tests/boards/adafruit_fruit_jam/test_picogame.mjs   (from ports/wasm, the Fruit Jam built)
import path from 'node:path';
import { cpSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../../tmpdir.mjs';
import { Simulator } from '../../../mcp/simulator.mjs';
import { dviPixelOf } from '../../../js/devices/dvi_monitor.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.join(here, '..', '..', '..', 'boards', 'adafruit_fruit_jam', 'demos', 'picogame_maze');
let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

const drive = await tempDir('fruit-jam-picogame-');
cpSync(path.join(demo, 'lib'), path.join(drive, 'lib'), { recursive: true });
const sim = new Simulator({ board: 'adafruit_fruit_jam', drive });
await sim.start();
async function run(lines, { during = null } = {}) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    sim.readConsole();
    sim.runFile('/t.py');
    if (during) await during();
    await sim.waitFor({ timeoutMs: 60000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}
// The monitor's copy of the framebuffer (refreshed about 15 times a second) and a pixel of it, as [r, g, b].
async function frame() {
    const before = sim.devices.dvi.frames;
    await sim.waitFor({ timeoutMs: 2000, until: () => sim.devices.dvi.frames > before });
    const m = sim.devices.dvi.mode, f = sim.devices.dvi.frame;
    const view = new DataView(f.buffer, f.byteOffset, f.byteLength);
    return { mode: m, at: (x, y) => dviPixelOf(view, m.stride, m.depth, x, y), bytes: f.slice() };
}
const near = (a, b, tol = 24) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

// ── What the build has ──
let out = await run([
    'import picogame as pg, picogame3d',
    'print("flags", pg.FRAMEBUFFER_SUPPORTED, pg.FAST_DISPLAY_SUPPORTED, pg.RGB444_SUPPORTED, picogame3d.FLOAT, pg.API_LEVEL)',
]);
check(/flags True True False 1 1/.test(out), 'picogame with its Framebuffer target and picogame3d in float (the RP2350\'s FPU), as the real firmware', out);

// ── The maze demo: picogame-libs' raycaster through pg.Framebuffer, steered with the buttons ──
await sim.writeDriveFile('code_maze.py', readFileSync(path.join(demo, 'code.py'), 'utf8'));
sim.readConsole();
sim.runFile('/code_maze.py');
await sim.waitFor({ timeoutMs: 20000, pattern: /BUTTON1 left/ });
await sim.waitFor({ timeoutMs: 600, minMs: 400 });
const f0 = await frame();
// 320x240 RGB565: sky above the horizon, floor below, the corridor's wall ahead in the middle.
const sky = f0.at(160, 5), floor = f0.at(160, 235);
check(f0.mode.width === 320 && f0.mode.height === 240 && f0.mode.depth === 16 && near(sky, [40, 60, 140]) && near(floor, [70, 60, 50]),
    `the maze on the DVI monitor: picodvi at 320x240, 16-bit (picogame_game.open_framebuffer), the sky and floor where the raycaster put them (sky ${sky}, floor ${floor})`);
sim.devices.buttons.BUTTON3.press();
await sim.waitFor({ timeoutMs: 700, minMs: 600 });
sim.devices.buttons.BUTTON3.release();
const f1 = await frame();
let changed = 0;
for (let i = 0; i < f0.bytes.length; i++) if (f0.bytes[i] !== f1.bytes[i]) changed++;
check(changed > 2000, `held BUTTON3 turns the view (${changed} bytes of the frame changed)`);
sim.devices.buttons.BUTTON2.press();
await sim.waitFor({ timeoutMs: 700, minMs: 600 });
sim.devices.buttons.BUTTON2.release();
const f2 = await frame();
changed = 0;
for (let i = 0; i < f1.bytes.length; i++) if (f1.bytes[i] !== f2.bytes[i]) changed++;
check(changed > 2000, `held BUTTON2 walks (${changed} bytes changed)`);
sim.interrupt();
await sim.waitFor({ timeoutMs: 5000, until: () => sim.state().phase !== 'code' });

let f3 = null;
// ── Real polygon 3D at 640x480 RGB332: a cube projected by picogame3d.project, filled by a pg.Triangles layer ──
out = await run([
    'import time, math, picogame as pg, picogame3d, picogame_game',
    'from array import array',
    'disp = picogame_game.open_framebuffer(640, 480)',
    'print("display", disp.width, disp.height, disp.framebuffer.color_depth)',
    'scene, a, b = picogame_game.setup(disp)',
    'print("strip buffers", a, b)',
    'P = [(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]',
    'F = [(0, 1, 2, 3), (5, 4, 7, 6), (4, 0, 3, 7), (1, 5, 6, 2), (3, 2, 6, 7), (4, 5, 1, 0)]',
    'COL = [pg.rgb565(255, 0, 0), pg.rgb565(0, 255, 0), pg.rgb565(0, 0, 255), pg.rgb565(255, 255, 0), pg.rgb565(0, 255, 255), pg.rgb565(255, 0, 255)]',
    // The camera 5 units in front of face 0 (z = -1), looking at the cube along +z.
    'cam = array("f", [0, 0, -5,  1, 0,  0, 1, 0,  0, 0, 1,  400, 320, 240, 0.1])',
    'pts = array("f", [c for p in P for c in p])',
    'sx, sy = array("h", [0] * 8), array("h", [0] * 8)',
    'picogame3d.project(cam, pts, 8, sx, sy)',
    'print("corner", sx[0], sy[0], sx[6], sy[6])',
    'verts, cols = array("h", [0] * 72), array("H", [0] * 12)',
    'tri = pg.Triangles(verts, cols)',
    'scene.add(tri)',
    'n = 0',
    'for i, f in enumerate(F):',
    '    x0, y0, x1, y1, x2, y2 = sx[f[0]], sy[f[0]], sx[f[1]], sy[f[1]], sx[f[2]], sy[f[2]]',
    '    if (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) < 0:',
    '        for t in ((f[0], f[1], f[2]), (f[0], f[2], f[3])):',
    '            for k, v in enumerate(t):',
    '                verts[n * 6 + k * 2] = sx[v]; verts[n * 6 + k * 2 + 1] = sy[v]',
    '            cols[n] = COL[i]',
    '            n += 1',
    'tri.count = n',
    'scene.refresh()',
    'print("triangles", n)',
    'time.sleep(0.3)',
    'pg.invert(picogame_game.target(disp), True)',
    'tri.count = n',
    'scene.refresh()',
    'print("inverted")',
    'time.sleep(1.5)',
], { during: async () => { await sim.waitFor({ timeoutMs: 20000, pattern: /inverted/ }); f3 = await frame(); } });
check(/display 640 480 8/.test(out) && /strip buffers None None/.test(out) && /triangles 2/.test(out),
    'picogame_game at 640x480 opens picodvi in 8 bits (RGB332, the only depth at that size) and the Scene needs no strip buffers on a Framebuffer', out);
const corner = /corner (-?\d+) (-?\d+) (-?\d+) (-?\d+)/.exec(out)?.slice(1).map(Number) || [];
// Focal 400: the front face 4 units away, its corners 100 px from the centre (320, 240); the back face 6 away, 66.7
// (truncated toward zero, as the C casts it).
check(corner.join() === '220,340,386,173', `picogame3d.project in float: corners at focal / depth from the centre (${corner.join(', ')})`, out);
const mid = f3.at(320, 240), edge = f3.at(20, 20);
check(f3.mode.depth === 8 && near(mid, [0, 255, 255], 40) && near(edge, [255, 255, 255], 40),
    `inverted (picogame.invert on a Framebuffer: XORed as it's composited): the red front face now cyan (${mid}), the black background white (${edge})`, out);

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
