// The OV5640 camera part (js/devices/ov5640.mjs) and imagecapture (CircuitPython's own binding over the port's
// common-hal, the RP2's rules) on a Pico 2 W, wired as the PiCowbell Camera guide, through the bundle's own
// adafruit_ov5640 driver (its autofocus firmware loaded, the camera's microcontroller started): the chip ID, an RGB565
// QQVGA capture (160x120, 38400 bytes) with the test pattern's pixels (white bar, red bar).
//   node sim_tests/camera/test_ov5640.mjs        (from ports/wasm, the Pico 2 W built; CPWASM_BUNDLE_LIB the bundle's lib)
import os from 'node:os';
import path from 'node:path';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
const drive = mkdtempSync(path.join(os.tmpdir(), 'ov5640-'));
cpSync(path.join(lib, 'adafruit_ov5640'), path.join(drive, 'lib', 'adafruit_ov5640'), { recursive: true });
writeFileSync(path.join(drive, 'code.py'), `import board, busio, digitalio, adafruit_ov5640
i2c = busio.I2C(board.GP5, board.GP4)
reset = digitalio.DigitalInOut(board.GP14)
cam = adafruit_ov5640.OV5640(i2c, data_pins=(board.GP6, board.GP7, board.GP8, board.GP9, board.GP10, board.GP11, board.GP12, board.GP13),
                             clock=board.GP3, vsync=board.GP0, href=board.GP2, mclk=None, shutdown=None, reset=reset,
                             size=adafruit_ov5640.OV5640_SIZE_QQVGA)
print("chip", hex(cam.chip_id))
cam.colorspace = adafruit_ov5640.OV5640_COLOR_RGB
buf = bytearray(cam.capture_buffer_size)
cam.capture(buf)
px = lambda x, y: buf[(y * cam.width + x) * 2] | (buf[(y * cam.width + x) * 2 + 1] << 8)
print("size", cam.width, cam.height, len(buf))
print("white", hex(px(2, 2)), "red", hex(px(102, 2)))
print("done")
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'camera', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'cam', type: 'ov5640', pins: { data0: 'GP6', pclk: 'GP3', vsync: 'GP0', href: 'GP2' } }] } });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 30000, until: () => /\ndone|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
const cam = sim.devices.custom.cam;
sim.close();
check(/chip 0x5640/.test(out), 'the driver reads the chip ID (0x5640) and loads its autofocus firmware (the camera\'s microcontroller started)', out);
check(/size 160 120 38400/.test(out) && cam.output().kind === 'rgb565', 'QQVGA in RGB565 from the driver\'s registers: 160x120, a 38400-byte buffer', out);
check(/white 0xffff red 0xf800/.test(out) && cam.captures === 1, 'one capture through imagecapture: the test pattern\'s white and red bars', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
