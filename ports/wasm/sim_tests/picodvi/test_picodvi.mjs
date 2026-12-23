// picodvi (CircuitPython's own binding over the port's common-hal/picodvi, the RP2350's rules) on the Pico 2 W, as the
// Pico DVI Sock guide uses it: a 320x240 16-bit framebuffer on the HSTX pins, shown through framebufferio; the DVI
// monitor's pixels (the bus's dviPixel); CircuitPython's own refusals: a size it hasn't, a pin outside GPIO12-19, a
// second framebuffer ("picodvi in use": the HSTX has one; its pins aren't claimed, so CircuitPython 11's free-pin
// checks pass); the DVI monitor part showing it, the picture doubled to its 640x480.  (The program releases displays
// between, as CircuitPython 10.3.2 needed: a failed Framebuffer() kept its display-bus slot there.)  When code.py ends
// CircuitPython shows its terminal there: the pixels are read while the program's picture is up.
//   node sim_tests/picodvi/test_picodvi.mjs        (from ports/wasm, the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('picodvi-');
await writeFile(path.join(drive, 'code.py'), `import board, picodvi, framebufferio, displayio, time
pins = dict(clk_dp=board.GP14, clk_dn=board.GP15, red_dp=board.GP12, red_dn=board.GP13,
            green_dp=board.GP18, green_dn=board.GP19, blue_dp=board.GP16, blue_dn=board.GP17)
try:
    picodvi.Framebuffer(300, 200, color_depth=16, **pins)
except ValueError as e:
    print("size:", e)
displayio.release_displays()
try:
    picodvi.Framebuffer(320, 240, color_depth=16, **dict(pins, clk_dp=board.GP2))
except ValueError as e:
    print("pin:", e)
displayio.release_displays()
fb = picodvi.Framebuffer(320, 240, color_depth=16, **pins)
print("fb", fb.width, fb.height, fb.color_depth)
try:
    picodvi.Framebuffer(320, 240, color_depth=16, **pins)
except Exception as e:
    print("second:", type(e).__name__, e)
display = framebufferio.FramebufferDisplay(fb, auto_refresh=False)
bmp = displayio.Bitmap(320, 240, 2)
pal = displayio.Palette(2)
pal[0] = 0x000000
pal[1] = 0xFF0000
for x in range(40, 120):
    for y in range(100, 110):
        bmp[x, y] = 1
g = displayio.Group()
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
display.root_group = g
display.refresh()
print("drawn")
time.sleep(2)
print("done")
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'dvi', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'mon', type: 'dvi_monitor', pins: {} }] } });     // (a DVI monitor on it: js/devices/dvi_monitor.mjs)
await sim.start();
sim.runFile('/code.py');
// (Read while the program's picture is up: when code.py ends, CircuitPython shows its terminal on the display, as a
// board does.)
await sim.waitFor({ timeoutMs: 20000, until: () => /\ndrawn|Error:/.test(sim.readConsole({ all: true })) });
await sim.waitFor({ timeoutMs: 1500, minMs: 500, until: () => false });
const dvi = sim.bus.dvi && { ...sim.bus.dvi }, red = sim.bus.dviPixel(60, 105), black = sim.bus.dviPixel(10, 10);
const mon = sim.devices.custom.mon, screen = new Uint8ClampedArray(640 * 480 * 4);
mon.paint(screen);
const at = (x, y) => JSON.stringify(Array.from(screen.slice((y * 640 + x) * 4, (y * 640 + x) * 4 + 3)));
const monitor = { mode: mon.mode && [mon.mode.outWidth, mon.mode.outHeight], frames: mon.frames, inside: at(120, 205), edge: at(238, 219), outside: at(242, 205), corner: at(20, 20) };
await sim.waitFor({ timeoutMs: 20000, until: () => /\ndone|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(/size: Invalid width and height/.test(out), 'a size the RP2350 hasn\'t (300x200): CircuitPython\'s "Invalid width and height"', out);
check(/pin: Invalid clk_dp pin/.test(out), 'a pin outside the HSTX\'s GPIO12-19: "Invalid clk_dp pin"', out);
check(/fb 320 240 16/.test(out) && dvi && dvi.stride === 640 && dvi.outWidth === 640 && dvi.outHeight === 480, `320x240 at 16 bits: a 640-byte row, scanned out as 640x480 (${JSON.stringify(dvi && [dvi.stride, dvi.outWidth, dvi.outHeight])})`, out);
check(/second: RuntimeError picodvi in use/.test(out), 'a second framebuffer: refused ("picodvi in use", as on a board)', out);
check(JSON.stringify(red) === '[255,0,0]' && JSON.stringify(black) === '[0,0,0]', `framebufferio drew into it: the monitor shows the red bar (${JSON.stringify(red)}) on black (${JSON.stringify(black)})`, out);
check(JSON.stringify(monitor.mode) === '[640,480]' && monitor.frames > 2 && monitor.inside === '[255,0,0]' && monitor.edge === '[255,0,0]' && monitor.outside === '[0,0,0]' && monitor.corner === '[0,0,0]',
    `the DVI monitor: 640x480, the picture doubled to fill it, the bar exactly in place (${JSON.stringify(monitor)})`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
