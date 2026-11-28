// espulp's FSM co-processor on the MagTag (espulp.ULP() with no argument, as on a board): CircuitPython's binding and
// the ESP port's own chip layer over the simulator's FSM interpreter (port/ulp_fsm_core.c: ESP-IDF's FSM hardware tests
// check it, sim_tests/ulp_fsm) and ESP-IDF's program format (ulp_load_binary's header and checks).  ulp_fsm_blink.ulpbin,
// built with ESP-IDF's own macros and loader (sim_tests/ulp_fsm/make_fsm_blink.c), counts its runs at word 0x400,
// toggles RTC GPIO 2 by REG_WR, WAKEs the main CPU every third run and halts: a bad header refused ("Invalid program");
// the default ULP() runs it; its WAKE ends a light sleep (ULPAlarm); GPIO 2 toggled; memorymap reads its count.
//   node sim_tests/espulp/test_espulp_fsm.mjs        (from ports/wasm, the MagTag built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../../mcp/simulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = tempDir('espulp-fsm-');
copyFileSync(path.join(here, 'ulp_fsm_blink.ulpbin'), path.join(drive, 'ulp.bin'));
writeFileSync(path.join(drive, 'code.py'), `import alarm, espulp, memorymap, microcontroller, time
prog = open("/ulp.bin", "rb").read()
ulp = espulp.ULP()
print("arch", ulp.arch == espulp.Architecture.FSM)
try:
    ulp.run(b"nope" + prog[4:])
except ValueError as e:
    print("bad:", e)
ulp.set_wakeup_period(0, 20000)
ulp.run(prog, pins=[microcontroller.pin.GPIO2])
t0 = time.monotonic()
woke = alarm.light_sleep_until_alarms(espulp.ULPAlarm(ulp))
print("woke", type(woke).__name__, round(time.monotonic() - t0, 2))
ulp.halt()
count = int.from_bytes(memorymap.AddressRange(start=0x50001000, length=4)[0:4], "little") & 0xffff
out = int.from_bytes(memorymap.AddressRange(start=0x60008400, length=4)[0:4], "little")
print("shared", count, (out >> 12) & 1)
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
check(/arch True/.test(out), 'espulp.ULP() with no argument: the FSM co-processor (the binding\'s default)', out);
check(/bad: Invalid program/.test(out), 'a program without ESP-IDF\'s magic: "Invalid program" (ulp_load_binary\'s ESP_ERR_NOT_SUPPORTED, the chip layer\'s message)', out);
const m = out.match(/woke ULPAlarm ([\d.]+)/);
check(!!m && +m[1] >= 0.04 && +m[1] < 2, `the FSM's WAKE ends light_sleep_until_alarms(ULPAlarm) on its third run, after two 20 ms periods (${m ? m[1] : '?'} s)`, out);
check(levels.length >= 2 && levels.includes(1) && levels.includes(0), `RTC GPIO 2 driven by the FSM's REG_WR, high and low by turns (${levels.slice(0, 6).join(',')})`, out);
const sh = out.match(/shared (\d+) (\d)/);
check(!!sh && +sh[1] >= 3 && +sh[2] === (+sh[1] & 1), `memorymap: the FSM's count at word 0x400 read at 0x50001000 (${sh ? sh[1] : '?'}), and RTC GPIO's output register, pin 2 = its parity (${sh ? sh[2] : '?'})`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
