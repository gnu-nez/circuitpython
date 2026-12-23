// espcamera on the MagTag: CircuitPython's binding and the ESP port's own chip layer (compiled as they are) over the
// simulator's esp32-camera driver API (port/esp_camera_sim.c) and the driver's own sensor.c, with an OV5640 part.
// Without a camera the constructor fails as a board's does (the driver's probe: ESP_ERR_CAMERA_NOT_DETECTED, which the
// ESP port reports as "Flash error 0x20001"); with one: the sensor's name from the driver's table, the size, an RGB565
// take as a Bitmap (the camera's big-endian RGB565: red reads 0xf8), the horizontal mirror, reconfigure to JPEG.
//   node sim_tests/espcamera/test_espcamera.mjs        (from ports/wasm, the MagTag built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../../mcp/simulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const run = async (withCam) => {
    const drive = tempDir('espcam-');
    copyFileSync(path.join(here, 'camera_program.py'), path.join(drive, 'code.py'));
    const parts = withCam ? [{ id: 'cam', type: 'ov5640', pins: { data0: 'GPIO38', pclk: 'GPIO2', vsync: 'GPIO46', href: 'A1' } }] : [];
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive,
        custom: parts.length ? { format: 'cpwasm-custom-board/1', name: 'cam', base: 'adafruit_magtag_2.9_grayscale', parts } : undefined });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)(done|no camera)|Error/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
};
const none = await run(false), cam = await run(true), out = none + '\n----\n' + cam;
check(!/Traceback/.test(out), 'both programs run without an error', out);
check(/no camera: Flash error 0x20001/.test(none), 'no camera: the constructor fails as a MagTag\'s ("Flash error 0x20001", the ESP port\'s report of ESP_ERR_CAMERA_NOT_DETECTED)', out);
check(/sensor OV5640 160 120 True True/.test(cam), 'the sensor: OV5640 (the driver\'s table), QQVGA 160x120, JPEG supported, RGB565', out);
check(/bitmap Bitmap 160 120 0xffff 0xf8/.test(cam), 'take(): a 160x120 Bitmap of the bars (white 0xffff; red 0xf8, the camera\'s big-endian RGB565)', out);
check(/mirrored True 0x0 0xffff/.test(cam), 'hmirror: the picture mirrored (black at the left, white at the right)', out);
check(/jpeg memoryview \d+ ffd8 ffd9 320 240/.test(cam), 'reconfigure to JPEG at QVGA: a JPEG (FFD8 ... FFD9), 320x240', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
