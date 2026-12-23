// External sensors with their Adafruit drivers, on the PyPortal's I2C bus:
// the STEMMA Soil Sensor (adafruit_seesaw: moisture_read, get_temp) and the
// MCP9600 thermocouple amplifier (adafruit_mcp9600: temperature,
// ambient_temperature), values set from the host part-way through.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/boards/adafruit_pyportal/test_sensors.mjs
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';
import { attachI2CPart } from '../../../js/devices/sensors.mjs';
import { PINS } from '../../../js/boards/adafruit_pyportal.mjs';

const B = process.env.CPWASM_BUNDLE_LIB;
if (!B) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const drive = await tempDir('sensors-');
await mkdir(path.join(drive, 'lib'));
for (const l of ['adafruit_seesaw', 'adafruit_mcp9600.py', 'adafruit_register']) await cp(path.join(B, l), path.join(drive, 'lib', l), { recursive: true });
await writeFile(path.join(drive, 'code.py'), [
    'import time, board, busio',
    'from adafruit_seesaw.seesaw import Seesaw',
    'import adafruit_mcp9600',
    'i2c = busio.I2C(board.SCL, board.SDA)',
    'soil = Seesaw(i2c, addr=0x36)',
    'tc = adafruit_mcp9600.MCP9600(i2c)',
    'print("first", soil.moisture_read(), round(soil.get_temp(), 1), tc.temperature, tc.ambient_temperature)',
    'time.sleep(0.6)',
    'print("later", soil.moisture_read(), round(tc.temperature, 2), round(tc.delta_temperature, 2))',
].join('\n'));
const sim = new Simulator({ board: 'adafruit_pyportal', drive });
await sim.start();
const soil = attachI2CPart(sim.bus, 'soil', { scl: PINS.scl, moisture: 350, celsius: 21.5 });
const tc = attachI2CPart(sim.bus, 'mcp9600', { scl: PINS.scl, celsius: 25, ambient: 22 });
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, until: () => /first /.test(sim.readConsole({ all: true, peek: true })) || sim.state().phase !== 'code' });
soil.setMoisture(1500); tc.setTemperature(201.25);       // while the program sleeps
await sim.waitFor({ timeoutMs: 20000, until: () => sim.state().phase !== 'code' });
const out = sim.readConsole({ all: true });
sim.close();
check(/first 350 21\.5 25\.0 22\.0/.test(out), `soil sensor and MCP9600 at the start: ${(out.match(/first .*/) || [out.slice(-300)])[0]}`);
check(/later 1500 201\.25 179\.25/.test(out), `values changed from the host: ${(out.match(/later .*/) || ['?'])[0]}`);
check(tc.type === 'K', `the MCP9600 set to a type ${tc.type} thermocouple by the driver`);
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
