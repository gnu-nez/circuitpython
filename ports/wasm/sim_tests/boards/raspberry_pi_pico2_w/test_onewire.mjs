// OneWire on the simulated Pico 2 W (onewireio: the port's common-hal/onewireio, its slots done by the
// host with the device models on that pin): a DS18B20 (js/devices/ds18b20.mjs) found by
// adafruit_onewire's ROM search and read by adafruit_ds18x20, as the Pico W HTTP Server guide does
// (on GP6).  From the bundle: CPWASM_BUNDLE_LIB.
//   node sim_tests/boards/raspberry_pi_pico2_w/test_onewire.mjs     (from ports/wasm, after building the Pico 2 W)
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, cp } from 'node:fs/promises';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('FAIL CPWASM_BUNDLE_LIB is not set (the Adafruit bundle\'s lib/)'); process.exit(1); }

const drive = await tempDir('onewire-');
await mkdir(path.join(drive, 'lib'));
for (const l of ['adafruit_onewire', 'adafruit_ds18x20.py']) await cp(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W with a DS18B20', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'temp', type: 'ds18b20', pins: { data: 'GP6' } }] } });
await sim.start();
await sim.writeDriveFile('t.py', [
    'import board, onewireio, time',
    'from adafruit_onewire.bus import OneWireBus',
    'from adafruit_ds18x20 import DS18X20',
    'ow = OneWireBus(board.GP6)',
    'roms = ow.scan()',
    'print("found:", len(roms), hex(roms[0].family_code), ow.crc8(roms[0].rom) == 0)',
    'ds = DS18X20(ow, roms[0])',
    'print("temp:", ds.temperature)',
    'ds.resolution = 9',
    'print("9-bit:", ds.resolution, ds.temperature)',
    'ds.resolution = 12',
    'print("waiting")',
    'time.sleep(1)',
    'print("now:", ds.temperature)',
    'print("empty line:", onewireio.OneWire(board.GP7).reset())',
    'print("done")',
].join('\n'));
sim.runFile('/t.py');
await sim.waitFor({ timeoutMs: 20000, minMs: 50, pattern: /waiting|Error/ });
sim.devices.custom.temp.celsius = 31.3125;                    // the Parts card's slider, while it waits
await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => sim.state().phase !== 'code' });
const out = sim.readConsole({ all: true });
sim.close();
check(/found: 1 0x28 True/.test(out), 'adafruit_onewire\'s ROM search finds the DS18B20 (family 0x28, its ROM\'s CRC right)');
check(/temp: 22\.5\b/.test(out), 'adafruit_ds18x20 reads its temperature (22.5 °C)');
check(/9-bit: 9 22\.5\b/.test(out), 'the resolution written (9 bits) and read back, the reading at it');
check(/now: 31\.3125\b/.test(out), 'the temperature set while the program runs (the Parts card\'s slider) is the next reading, at 12 bits');
check(/empty line: True/.test(out), 'a line with nothing on it: reset() is True (no presence pulse)');
check(/\bdone\b/.test(out), 'the program finished');
if (failed) console.log(out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
