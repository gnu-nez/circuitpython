// max3421e (CircuitPython's own binding and shared module over the simulator's USB host layer, port/usb_host_sim.c)
// on a PyPortal with a USB keyboard part: the binding's check (spi_bus a busio.SPI); a MAX3421E on board.SPI() with
// its chip select and interrupt pins; the keyboard found (usb.core) and read after detaching it from CircuitPython's USB
// keyboard workflow (on with max3421e in real firmware); not detached, the keyboard typing into the console.
//   node sim_tests/max3421e/test_max3421e.mjs        (from ports/wasm, the PyPortal built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const run = async (code, type, at) => {
    const drive = tempDir('max3421e-');
    writeFileSync(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'adafruit_pyportal', drive, custom: { format: 'cpwasm-custom-board/1', name: 'usb', base: 'adafruit_pyportal',
        parts: [{ id: 'kbd', type: 'usb_keyboard', pins: {} }] } });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => new RegExp(`(^|\\n)${at}[\\r\\n]|Error:`).test(sim.readConsole({ all: true })) });
    sim.devices.custom.kbd.type(type);
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
};
const read = await run(`import array, time, board, max3421e, usb.core
try:
    max3421e.Max3421E(None, chip_select=board.D3, irq=board.D4)
except TypeError as e:
    print("spi:", e)
m = max3421e.Max3421E(board.SPI(), chip_select=board.D3, irq=board.D4)
devices = list(usb.core.find(find_all=True))
print("count", len(devices))
k = devices[0]
print("ids", hex(k.idVendor), hex(k.idProduct), k.product)
k.set_configuration()
print("kernel", k.is_kernel_driver_active(0))
k.detach_kernel_driver(0)
buf = array.array("B", [0] * 8)
print("ready")
time.sleep(1)
got = []
while len(got) < 2:
    try:
        n = k.read(0x81, buf, timeout=2000)
        got.append(list(buf[:n]))
    except usb.core.USBTimeoutError:
        break
print("reports", got)
print("done")
`, 'h', 'ready');
const typed = await run(`import board, max3421e
m = max3421e.Max3421E(board.SPI(), chip_select=board.D3, irq=board.D4)
print("typing")
s = input()
print("typed", repr(s))
print("done")
`, 'Hi 7\n', 'typing');
const out = read + '\n----\n' + typed;
check(!/Traceback/.test(out), 'both programs run without an error', out);
check(/spi: spi_bus must be of type SPI, not NoneType/.test(read), 'the binding\'s check: spi_bus a busio.SPI', out);
check(/count 1/.test(read) && /ids 0x239a 0x8100 USB Keyboard/.test(read), 'a MAX3421E on board.SPI(): usb.core finds the keyboard', out);
check(/kernel True/.test(read) && /reports \[\[0, 0, 11, 0, 0, 0, 0, 0\], \[0, 0, 0, 0, 0, 0, 0, 0\]\]/.test(read), 'the keyboard workflow had it; detached, its reports read (h pressed, released)', out);
check(/typed 'Hi 7'/.test(typed), 'not detached, the keyboard types into the console: input() gets "Hi 7"', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
