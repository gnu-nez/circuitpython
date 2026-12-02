// The Circuit Playground Bluefruit with Adafruit's adafruit_circuitplayground
// (cp: the board's library, from the bundle as on a real one): buttons, the
// slide switch, tilt, light and temperature, NeoPixels, touch, a tone through
// audiopwmio, the microphone; and BLE: adafruit_ble's UART service advertised
// and a central (another board in this process) reading it.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/boards/circuitplayground_bluefruit/test_cpb.mjs
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';

const B = process.env.CPWASM_BUNDLE_LIB;
if (!B) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
// (neopixel too: adafruit_circuitplayground requires it, and the Bluefruit's real firmware freezes none, D35)
const LIBS = ['adafruit_circuitplayground', 'adafruit_lis3dh.py', 'adafruit_thermistor.py', 'adafruit_ble', 'neopixel.py'];

async function board(code, name = 'circuitplayground_bluefruit') {
    const drive = await tempDir('cpb-');
    await mkdir(path.join(drive, 'lib'));
    for (const l of LIBS) await cp(path.join(B, l), path.join(drive, 'lib', l), { recursive: true });
    await writeFile(path.join(drive, 'code.py'), code.join('\n'));
    const sim = new Simulator({ board: name, drive });
    await sim.start();
    return sim;
}

const cpb = await board(['import time, os', 'from adafruit_circuitplayground import cp', 'print("board", os.uname().machine)',
    'print("switch", cp.switch, "a", cp.button_a, "b", cp.button_b)', 'x, y, z = cp.acceleration', 'print("y", round(y))',
    'print("light", cp.light > 0, "temp", round(cp.temperature))', 'cp.pixels.fill((0, 0, 40))', 'cp.pixels.show()', 'print("touch A1", cp.touch_A1)',
    'cp.play_tone(440, 0.2)', 'print("tone played")', 'print("sound", cp.sound_level >= 0)']);
cpb.devices.buttons.A.press();
cpb.devices.touch.A1.touch?.(true);
// The ring's frames as written: once code.py ends, CircuitPython's status LED writes the whole ring (the Bluefruit's
// status NeoPixels are all ten: its real mpconfigboard.h), so the program's own frame is checked among them.
const frames = [];
const writePixels = cpb.devices.pixels.pixelData.bind(cpb.devices.pixels);
cpb.devices.pixels.pixelData = (bytes) => { writePixels(bytes); frames.push(cpb.devices.pixels.shown().map((p) => p.join())); };
cpb.runFile('/code.py');
await cpb.waitFor({ timeoutMs: 30000, until: () => cpb.state().phase !== 'code' });
const out = cpb.readConsole({ all: true });
check(/board Adafruit Circuit Playground Bluefruit with nRF52840/.test(out), `os.uname().machine: ${(out.match(/board .*/) || [out.slice(-400)])[0]}`);
check(/a True b False/.test(out) && /y 10/.test(out), `adafruit_circuitplayground on the Bluefruit: button A held, standing upright: ${(out.match(/switch .*/) || ['?'])[0]}, ${(out.match(/^y .*/m) || ['?'])[0]}`);
check(/light True temp 22/.test(out), `light and temperature: ${(out.match(/light .*/) || ['?'])[0]}`);
check(frames.some((f) => f.every((p) => p === '0,0,40')), `the NeoPixels: the program's frame written (${frames.length} frames; after the end, the status: ${cpb.devices.pixels.shown()[0]})`);
const tones = cpb.audio.history.map((h) => h.frequency);
check(/tone played/.test(out) && tones.some((f) => Math.abs(f - 440) < 10), `cp.play_tone(440) through audiopwmio: played ${tones.join(', ') || 'nothing'} Hz`);
cpb.close();

// BLE: one Bluefruit advertises the UART service and answers in capitals;
// another scans for it, connects and writes.
const peri = await board(['from adafruit_ble import BLERadio', 'from adafruit_ble.advertising.standard import ProvideServicesAdvertisement',
    'from adafruit_ble.services.nordic import UARTService', 'ble = BLERadio()', 'uart = UARTService()', 'ble.start_advertising(ProvideServicesAdvertisement(uart))',
    'print("advertising")', 'while not ble.connected:', '    pass', 'line = uart.readline()', 'uart.write(line.upper())', 'while ble.connected:', '    pass']);
peri.runFile('/code.py');
await peri.waitFor({ timeoutMs: 15000, until: () => /advertising/.test(peri.readConsole({ all: true })) });
const cent = await board(['import time', 'from adafruit_ble import BLERadio', 'from adafruit_ble.advertising.standard import ProvideServicesAdvertisement',
    'from adafruit_ble.services.nordic import UARTService', 'ble = BLERadio()', 'found = None',
    'for adv in ble.start_scan(ProvideServicesAdvertisement, timeout=5):', '    if UARTService in adv.services:', '        found = adv', '        break',
    'ble.stop_scan()', 'conn = ble.connect(found)', 'uart = conn[UARTService]', 'uart.write(b"bluefruit\\n")', 'time.sleep(0.3)', 'print("got", uart.readline())', 'conn.disconnect()']);
cent.runFile('/code.py');
await cent.waitFor({ timeoutMs: 20000, until: () => cent.state().phase !== 'code' });
check(/got b'BLUEFRUIT\\n'/.test(cent.readConsole({ all: true })), `BLE between two Bluefruits with adafruit_ble: ${(cent.readConsole({ all: true }).match(/got .*/) || [cent.readConsole({ all: true }).slice(-300)])[0]}`);
peri.close(); cent.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
