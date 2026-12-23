// usb_video on an RP2 board (the Pico 2 W by default): CircuitPython's binding and shared module over port/usb_video_sim.c
// and the shared device layer, the host computer played by the test (bus.usbVideoHost()): boot.py enables a 128 x 96
// framebuffer; in code.py enabling again is refused ("Cannot change USB devices now", the host having enumerated the
// board); USBFramebuffer is 128 x 96; displayio draws red on the left half and blue on the right through
// framebufferio; the host finds the streaming interface and the frame's width in the descriptors, commits a 50 ms
// interval, receives frames about that often (YUYV 4:2:2, 128 x 96 x 2 bytes), and decodes the left red, the right blue.
//   node sim_tests/usb_video/test_usb_video.mjs [board]       (from ports/wasm, the board built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BOARD = process.argv[2] || 'raspberry_pi_pico2_w';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = tempDir('usb-video-');
writeFileSync(path.join(drive, 'boot.py'), 'import usb_video\nusb_video.enable_framebuffer(128, 96)\nprint("boot enabled")\n');
writeFileSync(path.join(drive, 'code.py'), `import displayio, framebufferio, time, usb_video
try:
    usb_video.enable_framebuffer(64, 64)
except RuntimeError as e:
    print("again:", e)
fb = usb_video.USBFramebuffer()
print("size", fb.width, fb.height)
display = framebufferio.FramebufferDisplay(fb)
bitmap = displayio.Bitmap(fb.width, fb.height, 2)
palette = displayio.Palette(2)
palette[0] = 0xFF0000
palette[1] = 0x0000FF
bitmap.fill(0)
for y in range(fb.height):
    for x in range(fb.width // 2, fb.width):
        bitmap[x, y] = 1
group = displayio.Group()
group.append(displayio.TileGrid(bitmap, pixel_shader=palette))
display.root_group = group
display.refresh()
print("drawn")
time.sleep(2)
print("done")
`);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
const host = sim.bus.usbVideoHost();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 30000, until: () => /drawn|Error:/.test(sim.readConsole({ all: true })) });
host.open(50);
const t0 = Date.now();
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const elapsed = (Date.now() - t0) / 1000;
const st = host.state(), frame = host.frame(), n = host.received();
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback/.test(out), 'boot.py and the program run without an error', out);
check(/boot enabled/.test(out) && /again: Cannot change USB devices now/.test(out), 'boot.py enables the framebuffer; code.py enabling again: "Cannot change USB devices now"', out);
check(/size 128 96/.test(out), 'USBFramebuffer is 128 x 96, as boot.py asked', out);
check(!!st && st.itf >= 0 && st.width === 128, `the host finds the video-streaming interface (${st ? st.itf : '?'}) and the frame's width (${st ? st.width : '?'}) in the descriptors`, out);
check(!!frame && frame.length === 128 * 96 * 2, `a frame is 128 x 96 YUYV 4:2:2 (${frame ? frame.length : 0} bytes)`, out);
check(n >= 5, `the host commits a 50 ms interval and frames arrive (${n} in about ${elapsed.toFixed(1)} s)`, out);
const left = frame && host.rgb(10, 40, 128), right = frame && host.rgb(110, 40, 128);
check(!!left && left[0] > 180 && left[2] < 80, `the left half decodes red (${left})`, out);
check(!!right && right[2] > 180 && right[0] < 80, `the right half decodes blue (${right})`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
