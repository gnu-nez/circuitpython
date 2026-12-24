// Bluetooth LE between two simulated boards (js/devices/ble.mjs, the _bleio
// stand-in), with Adafruit's adafruit_ble: a peripheral advertising the
// Nordic UART service, a central that scans for it, connects, writes a line,
// and reads the peripheral's answer (the line in capitals) as a notification.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/ble/test_ble_uart.mjs [wasm]
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';

const B = process.env.CPWASM_BUNDLE_LIB;
if (!B) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
const WASM = process.argv[2] || 'build-standard-sdk34/circuitpython.wasm';
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

async function board(code) {
    const drive = await tempDir('ble-');
    await mkdir(path.join(drive, 'lib'));
    await cp(path.join(B, 'adafruit_ble'), path.join(drive, 'lib', 'adafruit_ble'), { recursive: true });
    await writeFile(path.join(drive, 'code.py'), code.join('\n'));
    const sim = new Simulator({ board: 'generic', drive, wasmPath: WASM });
    await sim.start();
    return sim;
}

const peripheral = await board([
    'from adafruit_ble import BLERadio',
    'from adafruit_ble.advertising.standard import ProvideServicesAdvertisement',
    'from adafruit_ble.services.nordic import UARTService',
    'ble = BLERadio()',
    'ble.name = "Peri"',
    'uart = UARTService()',
    'ble.start_advertising(ProvideServicesAdvertisement(uart))',
    'print("advertising", ble.advertising)',
    'while not ble.connected:',
    '    pass',
    'print("peripheral connected")',
    'line = uart.readline()',
    'print("peripheral got", line)',
    'uart.write(line.upper())',
    'while ble.connected:',
    '    pass',
    'print("peripheral disconnected")',
]);
const central = await board([
    'import time',
    'from adafruit_ble import BLERadio',
    'from adafruit_ble.advertising.standard import ProvideServicesAdvertisement',
    'from adafruit_ble.services.nordic import UARTService',
    'ble = BLERadio()',
    'from adafruit_ble.advertising import Advertisement',
    'found, name = None, None',
    'for adv in ble.start_scan(ProvideServicesAdvertisement, Advertisement, timeout=5):',
    '    if isinstance(adv, ProvideServicesAdvertisement) and UARTService in adv.services:',
    '        found = adv',
    '    elif adv.complete_name:',
    '        name = adv.complete_name     # the scan response',
    '    if found and name:',
    '        break',
    'ble.stop_scan()',
    'print("found UART service", found is not None, "named", name)',
    'conn = ble.connect(found)',
    'uart = conn[UARTService]',
    'uart.write(b"hello ble\\n")',
    'time.sleep(0.3)',
    'print("central got", uart.readline())',
    'conn.disconnect()',
    'print("central done")',
]);
// Both simulators are on the process's shared air (Simulator.bleAir).
peripheral.runFile('/code.py');
await peripheral.waitFor({ timeoutMs: 15000, until: () => /advertising True/.test(peripheral.readConsole({ all: true })) });
central.runFile('/code.py');
await central.waitFor({ timeoutMs: 20000, until: () => central.state().phase !== 'code' });
await peripheral.waitFor({ timeoutMs: 10000, until: () => peripheral.state().phase !== 'code' });
const p = peripheral.readConsole({ all: true }), c = central.readConsole({ all: true });
check(/found UART service True named Peri/.test(c), `the central's scan finds the peripheral's advertisement and, in its scan response, its name: ${(c.match(/found .*/) || [c.slice(-300)])[0]}`);
check(/peripheral connected/.test(p) && /peripheral got b'hello ble\\n'/.test(p), `the peripheral: connected, and the central's write arrives: ${(p.match(/peripheral got .*/) || [p.slice(-300)])[0]}`);
check(/central got b'HELLO BLE\\n'/.test(c), `the central reads the peripheral's notification: ${(c.match(/central got .*/) || [c.slice(-300)])[0]}`);
check(/central done/.test(c) && /peripheral disconnected/.test(p), 'disconnecting ends both sides');
// A board closed: its radio off the air (the air no longer keeps the board, nor its connections at the other end);
// a power cycle's board: its new radio in place of its old one.
const before = Simulator.bleAir.radios.size, oldRadio = central.ble;
await central.powerCycle();
const cycled = Simulator.bleAir.radios.size === before && !Simulator.bleAir.radios.has(oldRadio.id) && Simulator.bleAir.radios.has(central.ble.id);
peripheral.close();
const closed = Simulator.bleAir.radios.has(peripheral.ble.id);
central.close();
check(cycled && !closed && Simulator.bleAir.radios.size === before - 2,
    `the air: a power cycle's new radio in place of the old one, a closed board's radio off it (${before} radios, then ${Simulator.bleAir.radios.size})`);
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
