// _bleio's two flavours (modules/ble_sim/_bleio.py), as CircuitPython's: the HCI one on the SAMD51 and RP2 boards
// (Bluetooth through a co-processor on a UART: no adapter until a program makes one and sets it; the binding's
// argument checks; with no co-processor answering, hci.c's timeouts by CTS's level), the native one on the
// Bluefruit (its adapter built in; a new one refused); an AirLift part started in Bluetooth mode by the bundle's own
// adafruit_airlift (its boot banner on the UART, CS low at reset) making a Pico 2 W's adapter work.
//   node sim_tests/ble/test_bleio_hci.mjs        (from ports/wasm, the Pico 2 W and Bluefruit built; CPWASM_BUNDLE_LIB)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
const run = async (board, code, parts = []) => {
    const drive = tempDir('bleio-');
    for (const l of ['adafruit_airlift', 'adafruit_ble']) cpSync(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
    writeFileSync(path.join(drive, 'code.py'), code);
    const custom = parts.length ? { format: 'cpwasm-custom-board/1', name: 'b', base: board, parts } : undefined;
    const sim = new Simulator({ board, drive, custom });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
};
const hci = await run('raspberry_pi_pico2_w', `import _bleio, board, busio, digitalio
print("adapter", _bleio.adapter)
try:
    _bleio.Adapter(uart=None, rts=None, cts=None)
except TypeError as e:
    print("types:", e)
try:
    _bleio.Adapter()
except TypeError as e:
    print("missing:", e)
try:
    _bleio.set_adapter(5)
except TypeError as e:
    print("set:", e)
uart = busio.UART(board.GP0, board.GP1, baudrate=115200)
rts = digitalio.DigitalInOut(board.GP2)
rts.switch_to_output()
cts = digitalio.DigitalInOut(board.GP3)
a = _bleio.Adapter(uart=uart, rts=rts, cts=cts)
_bleio.set_adapter(a)
print("set", _bleio.adapter is a, "cts", cts.value)
try:
    a.address
except _bleio.BluetoothError as e:
    print("no coprocessor:", e)
print("done")
`);
const native = await run('circuitplayground_bluefruit', `import _bleio
print("adapter", _bleio.adapter is not None)
try:
    _bleio.Adapter()
except NotImplementedError as e:
    print("new:", e)
try:
    _bleio.set_adapter(_bleio.adapter)
except NotImplementedError as e:
    print("set native:", e)
print("done")
`);
const airlift = await run('raspberry_pi_pico2_w', `import board, _bleio
from adafruit_airlift.esp32 import ESP32
esp = ESP32(reset=board.GP15, gpio0=board.GP12, busy=board.GP14, chip_select=board.GP13, tx=board.GP16, rx=board.GP17)
a = esp.start_bluetooth()
print("module adapter", _bleio.adapter)
try:
    _bleio.Adapter(uart=a._hci[0], rts=a._hci[1], cts=a._hci[2])
except RuntimeError as e:
    print("second:", e)
from adafruit_ble import BLERadio
from adafruit_ble.advertising.standard import ProvideServicesAdvertisement
from adafruit_ble.services.nordic import UARTService
ble = BLERadio(a)
uart = UARTService()
ble.start_advertising(ProvideServicesAdvertisement(uart))
print("advertising", ble.advertising)
_bleio.set_adapter(a)
print("airlift", type(a).__name__, a.enabled, a.address is not None)
print("done")
`, [{ id: 'esp', type: 'airlift', pins: { cs: 'GP13', busy: 'GP14', reset: 'GP15', gpio0: 'GP12', tx: 'GP16', rx: 'GP17' } }]);
const out = hci + '\n----\n' + native + '\n----\n' + airlift;
check(!/Traceback/.test(out), 'the three programs run without an error', out);
check(/adapter None/.test(hci), 'an HCI board (Pico 2 W): no adapter until one is set', out);
check(/types: uart must be of type UART, not NoneType/.test(hci) && /missing: 'uart' argument required/.test(hci), 'the HCI Adapter\'s checks, the binding\'s messages (type; missing argument)', out);
check(/set: adapter must be of type Adapter or None, not int/.test(hci) && /set True/.test(hci), 'set_adapter: its type check, then the adapter set', out);
const cts = (hci.match(/cts (True|False)/) || [])[1];
check(cts === 'True' ? /no coprocessor: Timeout waiting to write HCI request/.test(hci) : /no coprocessor: Timeout waiting for HCI response/.test(hci),
    `no co-processor answering: hci.c's timeout for CTS ${cts} (active low)`, out);
check(/adapter True/.test(native) && /new: Cannot create a new Adapter; use _bleio\.adapter;/.test(native) && /set native: Read-only/.test(native), 'the Bluefruit (native): its adapter built in, a new one refused, set_adapter "Read-only"', out);
check(/module adapter None/.test(airlift) && /second: Too many Adapters/.test(airlift) && /advertising True/.test(airlift),
    'HCI: Adapter(...) claims CircuitPython\'s one adapter object (a second: "Too many Adapters"); BLERadio(adapter) advertises a service without set_adapter, as a PyPortal program does', out);
check(/airlift Adapter True True/.test(airlift), 'an AirLift part started by adafruit_airlift (its boot banner, Bluetooth mode): the adapter enabled and answering', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
