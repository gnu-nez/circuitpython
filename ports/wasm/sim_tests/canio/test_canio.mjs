// canio on the MagTag: CircuitPython's binding and the ESP port's own chip layer (compiled as they are) over the
// simulator's ESP-IDF TWAI driver (port/twai_sim.c) and the CAN bus the boards of a session share (js/devices/
// can_bus.mjs).  A board alone: loopback with an extended-ID match (the controller's acceptance filter); normal mode
// with nobody to acknowledge (transmit errors counted).  Two boards: the constructor's and the Listener's checks (one
// hardware filter: one listener, one match); a standard match (0x100 with mask 0x700) letting through two messages
// and a remote transmission request, and not a fourth frame outside it.
//   node sim_tests/canio/test_canio.mjs        (from ports/wasm, the MagTag built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const PINS = 'import canio, microcontroller, time\nP = lambda n: getattr(microcontroller.pin, "GPIO%d" % n)\n';
const start = async (code, mark) => {
    const drive = tempDir('canio-');
    writeFileSync(path.join(drive, 'code.py'), PINS + code);
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => new RegExp(`(^|\\n)${mark}[\\r\\n]|Error:`).test(sim.readConsole({ all: true })) });
    return sim;
};
const finish = async (sim) => {
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
};
const alone = await finish(await start(`can = canio.CAN(P(38), P(39), loopback=True)
l = can.listen(matches=[canio.Match(0x12345, extended=True)], timeout=0.5)
can.send(canio.Message(0x12345, b"ext", extended=True))
can.send(canio.Message(0x12346, b"no", extended=True))
can.send(canio.Message(0x345, b"std"))
m = l.receive()
print("loop", hex(m.id), m.extended, bytes(m.data), l.receive())
l.deinit()
can.deinit()
can = canio.CAN(P(38), P(39))
can.send(canio.Message(0x1, b"x"))
print("alone", can.transmit_error_count)
print("done")
`, 'done'));
const a = await start(`try:
    canio.CAN(P(38), P(39), baudrate=300000)
except ValueError as e:
    print("baud:", e)
try:
    canio.CAN(P(38), P(39), loopback=True, silent=True)
except ValueError as e:
    print("modes:", e)
can = canio.CAN(P(38), P(39), baudrate=500000)
print("can", can.baudrate, can.state == canio.BusState.ERROR_ACTIVE)
try:
    can.listen(matches=[canio.Match(1), canio.Match(2)])
except ValueError as e:
    print("two matches:", e)
listener = can.listen(matches=[canio.Match(0x100, mask=0x700)], timeout=0.5)
try:
    can.listen()
except ValueError as e:
    print("second listener:", e)
print("ready")
time.sleep(2)
got = []
while True:
    m = listener.receive()
    if m is None:
        break
    got.append((type(m).__name__, hex(m.id), bytes(m.data) if isinstance(m, canio.Message) else m.length))
print("got", got)
print("done")
`, 'ready');
const b = await finish(await start(`can = canio.CAN(P(38), P(39), baudrate=500000)
for m in [canio.Message(0x123, b"hello"), canio.Message(0x200, b"skip"), canio.Message(0x1ab, b"\\x01\\x02"), canio.RemoteTransmissionRequest(0x150, 4)]:
    can.send(m)
print("sent", can.transmit_error_count)
print("done")
`, 'done'));
const recv = await finish(a);
const out = alone + '\n----\n' + recv + '\n----\n' + b;
check(!/Traceback/.test(out), 'the three programs run without an error', out);
check(/loop 0x12345 True b'ext' None/.test(alone), 'loopback, an extended match: its own frame back, the others filtered out (the acceptance filter)', out);
check(/alone 8/.test(alone), 'normal mode with nobody to acknowledge: transmit errors counted (8)', out);
check(/baud: Baudrate not supported by peripheral/.test(recv) && /modes: loopback \+ silent mode not supported by peripheral/.test(recv), 'the ESP chip layer\'s checks: the baud rate; loopback with silent', out);
check(/can 500000 True/.test(recv), 'a controller at 500 kbit/s, error-active', out);
check(/two matches: Filters too complex/.test(recv) && /second listener: All RX FIFOs in use/.test(recv), 'one hardware filter: one match, one listener (the ESP chip layer\'s messages)', out);
check(/got \[\('Message', '0x123', b'hello'\), \('Message', '0x1ab', b'\\x01\\x02'\), \('RemoteTransmissionRequest', '0x150', 4\)\]/.test(recv),
    'between two boards: a standard match (0x100/0x700) lets through two messages and a remote transmission request, not 0x200', out);
check(/sent 0/.test(b), 'the sender, acknowledged: no transmit errors', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
