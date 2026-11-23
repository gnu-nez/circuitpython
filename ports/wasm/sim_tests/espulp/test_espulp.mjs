// espulp on the MagTag: CircuitPython's binding and the ESP port's own chip layer (compiled as they are) over the
// simulator's ULP-RISC-V (the RV32IMC interpreter riscv-tests checks; port/ulp_sim.c's RTC memory, registers, RTC GPIO,
// halt and wake-up timer; port/espulp_sim.c, the main CPU's side), with a real program (ulp_blink.S: counts its runs,
// toggles RTC GPIO 2, wakes the main CPU every third run, halts).  The chip layer's checks (FSM not yet in the
// simulator; "Program too long"; "Already running"; the pin claimed); ULPAlarm ending a light sleep when the
// co-processor wakes the main CPU; GPIO 2 toggled by the co-processor (seen by a device on the bus).
//   node sim_tests/espulp/test_espulp.mjs        (from ports/wasm, the MagTag built)
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../../mcp/simulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = mkdtempSync(path.join(os.tmpdir(), 'espulp-'));
copyFileSync(path.join(here, 'ulp_blink.bin'), path.join(drive, 'ulp.bin'));
writeFileSync(path.join(drive, 'code.py'), `import alarm, digitalio, espulp, microcontroller, time
prog = open("/ulp.bin", "rb").read()
try:
    espulp.ULP()
except NotImplementedError:
    print("fsm: not implemented")
ulp = espulp.ULP(espulp.Architecture.RISCV)
try:
    ulp.run(bytes(9000))
except ValueError as e:
    print("long:", e)
ulp.set_wakeup_period(0, 20000)
ulp.run(prog, pins=[microcontroller.pin.GPIO2])
try:
    ulp.run(prog)
except RuntimeError as e:
    print("again:", e)
try:
    digitalio.DigitalInOut(microcontroller.pin.GPIO2)
except ValueError as e:
    print("pin:", e)
t0 = time.monotonic()
woke = alarm.light_sleep_until_alarms(espulp.ULPAlarm(ulp))
print("woke", type(woke).__name__, round(time.monotonic() - t0, 2))
ulp.halt()
import memorymap
count = int.from_bytes(memorymap.AddressRange(start=0x50001000, length=4)[0:4], "little")
out = int.from_bytes(memorymap.AddressRange(start=0x60008400, length=4)[0:4], "little")
print("shared", count, (out >> 12) & 1)
fast = memorymap.AddressRange(start=0x3ff9e000, length=8)
fast[0:4] = b"\x01\x02\x03\x04"
print("fast", bytes(fast[0:4]).hex(), fast[2])
try:
    memorymap.AddressRange(start=0x3fc00000, length=4)
except ValueError as e:
    print("range:", e)
try:
    memorymap.AddressRange(start=0x50001ffc, length=8)
except ValueError as e:
    print("cross:", e)
print("done")
`);
const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
const levels = [];
await sim.start();
sim.bus.addPinDevice({ onPinChanged: (pin, value) => { if (pin === 2) levels.push(value); } });
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
check(/fsm: not implemented/.test(out), 'ULP() (the FSM co-processor by default): not in the simulator yet, NotImplementedError (the chip layer\'s own branch)', out);
check(/long: Program too long/.test(out), 'a program over 8144 bytes: "Program too long"', out);
check(/again: Already running/.test(out), 'run while it runs: "Already running" (the ULP timer\'s bit, in the register model both CPUs share)', out);
check(/pin: GPIO2 in use/.test(out), 'the co-processor\'s pin claimed: "GPIO2 in use"', out);
const m = out.match(/woke ULPAlarm ([\d.]+)/);
check(!!m && +m[1] >= 0.04 && +m[1] < 2, `light_sleep_until_alarms(ULPAlarm): ended by the co-processor waking the main CPU (its third run, after two 20 ms periods: ${m ? m[1] : '?'} s)`, out);
check(levels.length >= 2 && levels.includes(1) && levels.includes(0), `RTC GPIO 2 driven by the co-processor, high and low by turns (${levels.slice(0, 6).join(',')})`, out);
const sh = out.match(/shared (\d+) (\d)/);
check(!!sh && +sh[1] >= 3 && +sh[2] === (+sh[1] & 1), `memorymap: the run count the ULP program keeps at its 0x1000, read at 0x50001000 (${sh ? sh[1] : '?'}), and the RTC GPIO output register through 0x60008400, pin 2 = the count's parity (${sh ? sh[2] : '?'}): one memory, one set of registers`, out);
check(/fast 01020304 3/.test(out), 'memorymap: RTC fast memory written and read back', out);
check(/range: Address range not allowed/.test(out) && /cross: Address range not allowed/.test(out), 'memorymap: outside the ranges, and across a range\'s end: "Address range not allowed" (the ESP port\'s rule)', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
