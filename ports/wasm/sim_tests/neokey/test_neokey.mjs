// The NeoKey 1x4 part (js/devices/neokey.mjs: seesaw, an ATtiny817 at 0x30) through the bundle's own adafruit_neokey
// on a Pico 2 W: the chip ID the seesaw driver accepts (0x87), a held key read pressed, a key's NeoPixel set red (the
// driver's brightness 0.2: 50).  The RP2040_PiCowbell_Timelapse guide uses it (with the OV5640 and ST7789 parts).
//   node sim_tests/neokey/test_neokey.mjs        (from ports/wasm, the Pico 2 W built; CPWASM_BUNDLE_LIB the bundle's lib)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { cpSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
const drive = tempDir('neokey-');
for (const l of ['adafruit_neokey', 'adafruit_seesaw', 'adafruit_bus_device', 'neopixel.mpy', 'neopixel.py', 'adafruit_pixelbuf.mpy', 'adafruit_pixelbuf.py'])
    if (existsSync(path.join(lib, l))) cpSync(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
writeFileSync(path.join(drive, 'code.py'), `import board, busio, time
from adafruit_neokey.neokey1x4 import NeoKey1x4
nk = NeoKey1x4(busio.I2C(board.GP5, board.GP4), addr=0x30)
print("chip", hex(nk.chip_id))
time.sleep(0.5)
print("keys", [nk[i] for i in range(4)])
nk.pixels[2] = 0xFF0000
print("done")
time.sleep(1)
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'neokey', base: 'raspberry_pi_pico2_w', parts: [{ id: 'nk', type: 'neokey1x4', pins: {} }] } });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 10000, until: () => /chip|Error:/.test(sim.readConsole({ all: true })) });
const nk = sim.devices.custom.nk;
nk.press(1);
await sim.waitFor({ timeoutMs: 10000, until: () => /\ndone|Error:/.test(sim.readConsole({ all: true })) });
await sim.waitFor({ timeoutMs: 600, minMs: 400, until: () => false });
const out = sim.readConsole({ all: true });
sim.close();
check(/chip 0x87/.test(out), 'the seesaw driver accepts the NeoKey\'s ATtiny817 (0x87)', out);
check(/keys \[False, True, False, False\]/.test(out), 'a held key (2) reads pressed, the others not', out);
check(JSON.stringify(nk.pixel(2)) === '[50,0,0]' && nk.shows >= 1, `key 3's NeoPixel red at the driver's brightness 0.2 (${JSON.stringify(nk.pixel(2))})`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
