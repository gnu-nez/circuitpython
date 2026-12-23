// memorymap on the RP2 and nRF boards (common-hal/memorymap/AddressRange_rp2.c, _nrf.c: each port's rules mirrored, the
// GPIO registers on the simulated pins; offsets from the pico-sdk and nrfx headers at 10.3.2's pins, the same at 11.0.1's).
//   RP2 (the Feather RP2040, the Pico 2 W's RP2350: their SIO offsets differ): a range crossing a region's end and one past
//   the last region refused ("Address range not allowed"); a range in an unmapped gap accepted, and a one-byte read
//   inside SRAM (RP2040: SRAM0 0x21000100, the region after it SYSINFO; RP2350: 0x20000100) refused as an IO access (the port's check as written: a CircuitPython bug, in 10.3.2 and 11.0.1); flash
//   read-only; a digitalio output driven through GPIO_OUT_SET/CLR, seen by a device; a driven input read through GPIO_IN;
//   an unclaimed pin not driven through SIO (its function isn't SIO).
//   nRF (the Bluefruit): past the peripherals refused; flash reads 0 and ignores writes; IN reads a driven pin; DIRSET and
//   OUTSET drive a pin no peripheral holds.
//   node sim_tests/memorymap/test_memorymap.mjs [board]       (from ports/wasm, the board built; the Pico 2 W by default)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BOARD = process.argv[2] || 'raspberry_pi_pico2_w';
const nrf = BOARD === 'circuitplayground_bluefruit';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const levels = {};
const drive = tempDir('memorymap-');
const SIO = BOARD === 'raspberry_pi_pico2_w'
    ? { IN: 0x04, OUT_SET: 0x18, OUT_CLR: 0x20, OE_SET: 0x38 }          // RP2350 (hardware/regs/sio.h)
    : { IN: 0x04, OUT_SET: 0x14, OUT_CLR: 0x18, OE_SET: 0x24 };         // RP2040
const rp2 = `import board, digitalio, memorymap, microcontroller, time
def word(a):
    return int.from_bytes(memorymap.AddressRange(start=a, length=4)[0:4], "little")
def put(a, v):
    memorymap.AddressRange(start=a, length=4)[0:4] = v.to_bytes(4, "little")
for name, start, length in (("cross", 0xd0000000, 0x2000), ("past", 0xf0000000, 4)):
    try:
        memorymap.AddressRange(start=start, length=length)
        print(name, "accepted")
    except ValueError as e:
        print(name, e)
memorymap.AddressRange(start=0x30000000, length=4)
print("gap accepted")
try:
    memorymap.AddressRange(start=${BOARD === 'raspberry_pi_pico2_w' ? '0x20000100' : '0x21000100'}, length=4)[0]
    print("sram byte read")
except RuntimeError as e:
    print("sram byte:", e)
try:
    memorymap.AddressRange(start=0x10000000, length=4)[0] = 1
except RuntimeError as e:
    print("flash:", e)
out = digitalio.DigitalInOut(microcontroller.pin.GPIO15)
out.switch_to_output(False)
put(0xd0000000 + ${SIO.OUT_SET}, 1 << 15)
time.sleep(0.05)
print("set", out.value)
put(0xd0000000 + ${SIO.OUT_CLR}, 1 << 15)
time.sleep(0.05)
print("clr", out.value)
inp = digitalio.DigitalInOut(microcontroller.pin.GPIO14)
time.sleep(0.1)
print("in", (word(0xd0000000 + ${SIO.IN}) >> 14) & 1)
put(0xd0000000 + ${SIO.OE_SET}, 1 << 16)
put(0xd0000000 + ${SIO.OUT_SET}, 1 << 16)
time.sleep(0.05)
print("done")
`;
const nrfProgram = `import board, memorymap, time
def word(a):
    return int.from_bytes(memorymap.AddressRange(start=a, length=4)[0:4], "little")
def put(a, v):
    memorymap.AddressRange(start=a, length=4)[0:4] = v.to_bytes(4, "little")
try:
    memorymap.AddressRange(start=0x60000000, length=4)
    print("past accepted")
except ValueError as e:
    print("past", e)
put(0x1000, 0x12345678)
print("flash", word(0x1000))
time.sleep(0.1)
print("in", (word(0x50000510) >> 29) & 1)
put(0x50000518, 1 << 3)
put(0x50000508, 1 << 3)
time.sleep(0.05)
print("done")
`;
writeFileSync(path.join(drive, 'code.py'), nrf ? nrfProgram : rp2);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
sim.bus.addPinDevice({ onPinChanged: (pin, value) => { (levels[pin] ||= []).push(value); } });
sim.bus.drivePin(nrf ? 29 : 14, 1);
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
if (nrf) {
    check(/past Address range not allowed/.test(out), 'nRF: past the peripherals (0x60000000): "Address range not allowed"', out);
    check(/flash 0\b/.test(out), 'nRF: flash reads 0 and a write to it is ignored (the NVMC not in write mode)', out);
    check(/in 1\b/.test(out), 'nRF: IN (P0 0x50000510) reads pin 29 as the device drives it', out);
    check((levels[3] || []).includes(1), `nRF: DIRSET and OUTSET drive P0.03, a pin no peripheral holds (${(levels[3] || []).join(',')})`, out);
} else {
    check(/cross Address range not allowed/.test(out) && /past Address range not allowed/.test(out), 'RP2: a range crossing a region\'s end, and one past the last region: "Address range not allowed"', out);
    check(/gap accepted/.test(out), 'RP2: a range in an unmapped gap (0x30000000) accepted, as the port\'s check is written (a CircuitPython bug, in 10.3.2 and 11.0.1)', out);
    check(/sram byte: Unable to access unaligned IO register/.test(out), `RP2: a one-byte read inside SRAM (${BOARD === 'raspberry_pi_pico2_w' ? '0x20000100' : 'SRAM0 0x21000100'}) refused as an IO access (judged by the next region, SYSINFO: the same bug)`, out);
    check(/flash: Unable to write to read-only memory/.test(out), 'RP2: flash (XIP) is read-only', out);
    check(/set True/.test(out) && /clr False/.test(out) && (levels[15] || []).includes(1), `RP2: a digitalio output (GPIO15) driven through SIO's GPIO_OUT_SET and _CLR (${BOARD === 'raspberry_pi_pico2_w' ? 'RP2350' : 'RP2040'} offsets), seen by a device`, out);
    check(/in 1\b/.test(out), 'RP2: GPIO_IN reads GPIO14 as the device drives it', out);
    check(!(levels[16] || []).includes(1), 'RP2: an unclaimed pin (GPIO16) isn\'t driven through SIO (its function isn\'t SIO)', out);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
