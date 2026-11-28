// The Pico 2 W's parts and modules for the Pico guides, through the bundle's libraries: an MCP9808
// (adafruit_mcp9808: its identity checked, a reading, a change while it runs), a PCF8523 real-time clock
// (adafruit_pcf8523: "lost power" until set, then running on from what was set), an SD card (sdcardio:
// mounted at /sd, a file written lands in the drive's .sdcard folder, the card), and audiopwmio playing.
// The PiCowbell Adalogger guide's set-up.  CPWASM_BUNDLE_LIB: the bundle's lib/.
//   node sim_tests/boards/raspberry_pi_pico2_w/test_parts.mjs     (from ports/wasm, after building the Pico 2 W)
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, cp, readFile } from 'node:fs/promises';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('FAIL CPWASM_BUNDLE_LIB is not set (the Adafruit bundle\'s lib/)'); process.exit(1); }
const drive = await tempDir('pico2w-parts-');
await mkdir(path.join(drive, 'lib')); await mkdir(path.join(drive, '.sdcard')); await mkdir(path.join(drive, 'sd'));
for (const l of ['adafruit_mcp9808.py', 'adafruit_pcf8523', 'adafruit_bus_device', 'adafruit_register']) await cp(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true }).catch(() => {});
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W, the Adalogger set-up', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'temp', type: 'mcp9808', i2c: { scl: 'GP5', sda: 'GP4' } }, { id: 'rtc', type: 'pcf8523', i2c: { scl: 'GP5', sda: 'GP4' } }] } });
await sim.start();
await sim.writeDriveFile('t.py', [
    'import time, board, busio, sdcardio, storage, audiopwmio, audiocore, array, adafruit_mcp9808',
    'from adafruit_pcf8523.pcf8523 import PCF8523',
    'i2c = busio.I2C(board.GP5, board.GP4)',
    'mcp = adafruit_mcp9808.MCP9808(i2c)',
    'print("mcp9808:", mcp.temperature)',
    'rtc = PCF8523(i2c)',
    'print("lost power:", rtc.lost_power)',
    'rtc.datetime = time.struct_time((2026, 11, 17, 10, 30, 0, 1, -1, -1))',
    'time.sleep(2)',
    't = rtc.datetime',
    'print("rtc:", t.tm_year, t.tm_mon, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec >= 1, "lost power:", rtc.lost_power)',
    'storage.mount(storage.VfsFat(sdcardio.SDCard(busio.SPI(board.GP18, board.GP19, board.GP16), board.GP17)), "/sd")',
    'with open("/sd/log.csv", "w") as f:',
    '    f.write("time,celsius\\n10:30,%.2f\\n" % mcp.temperature)',
    'print("sd written")',
    'pwm = audiopwmio.PWMAudioOut(board.GP0)',
    'pwm.play(audiocore.RawSample(array.array("h", [0, 9000, 0, -9000] * 100), sample_rate=8000))',
    'print("pwm playing:", pwm.playing)',
    'print("waiting")',
    'time.sleep(1)',
    'print("now:", mcp.temperature)',
].join('\n'));
sim.runFile('/t.py');
await sim.waitFor({ timeoutMs: 20000, minMs: 50, pattern: /waiting|Error/ });
sim.devices.custom.temp.celsius = 31.5;
await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => sim.state().phase !== 'code' });
const out = sim.readConsole({ all: true });
sim.close();
const csv = await readFile(path.join(drive, '.sdcard', 'log.csv'), 'utf8').catch(() => '');
check(/mcp9808: 22\.25\b/.test(out), 'an MCP9808: adafruit_mcp9808 finds it (its manufacturer and device ids) and reads 22.25 °C');
check(/lost power: True/.test(out), 'a PCF8523 not yet set says it lost power');
check(/rtc: 2026 11 17 10 30 True lost power: False/.test(out), 'set, it keeps the time and runs on (seconds pass), and no longer says it lost power');
check(/sd written/.test(out) && /10:30,22\.25/.test(csv), `an SD card mounted at /sd: the file written is on the card, the drive's .sdcard folder (${JSON.stringify(csv)})`);
check(/pwm playing: True/.test(out), 'audiopwmio: a sample plays on GP0');
check(/now: 31\.5\b/.test(out), 'the MCP9808 set while the program runs (the Parts card\'s slider) is the next reading');
if (failed) console.log(out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
