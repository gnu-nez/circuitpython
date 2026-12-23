// espulp's ULPAlarm from deep sleep on the MagTag, over USB (CircuitPython pretends to sleep) and on battery (the chip
// sleeps and resets): the co-processor keeps running while the main CPU sleeps and wakes it (its third run, as
// ulp_blink.S does), alarm.wake_alarm is a ULPAlarm, and the RTC slow memory the co-processor counts in is kept
// through the sleep (read with memorymap afterwards).
//   node sim_tests/espulp/test_espulp_deep.mjs        (from ports/wasm, the MagTag built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../../mcp/simulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
for (const power of ['usb', 'battery']) {
    const drive = tempDir('espulp-deep-');
    copyFileSync(path.join(here, 'ulp_blink.ulpbin'), path.join(drive, 'ulp.bin'));
    writeFileSync(path.join(drive, 'code.py'), `import alarm, espulp, memorymap, microcontroller
print("boot", microcontroller.cpu.reset_reason, type(alarm.wake_alarm).__name__)
if alarm.wake_alarm is None:
    ulp = espulp.ULP(espulp.Architecture.RISCV)
    ulp.set_wakeup_period(0, 20000)
    ulp.run(open("/ulp.bin", "rb").read())
    alarm.exit_and_deep_sleep_until_alarms(espulp.ULPAlarm(ulp))
count = int.from_bytes(memorymap.AddressRange(start=0x50001000, length=4)[0:4], "little")
print("woke by", type(alarm.wake_alarm).__name__, "count", count)
`);
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
    await sim.start();
    sim.setPower(power);
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => /woke by|Traceback/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    const m = out.match(/woke by (\w+) count (\d+)/);
    check(!/Traceback/.test(out) && !!m && m[1] === 'ULPAlarm', `${power}: woken from deep sleep by the co-processor: alarm.wake_alarm a ULPAlarm`, out);
    check(!!m && +m[2] >= 3, `${power}: the RTC slow memory kept through the sleep: the co-processor's count read with memorymap (${m ? m[2] : '?'})`, out);
    const boots = [...out.matchAll(/boot (\S+) (\w+)/g)].map((b) => `${b[1]} ${b[2]}`);
    const second = boots[1] || '';
    check(power === 'usb' ? second === 'microcontroller.ResetReason.POWER_ON ULPAlarm' : second === 'microcontroller.ResetReason.DEEP_SLEEP_ALARM ULPAlarm',
        `${power}: the boot after the sleep: ${second || '?'} (${power === 'usb' ? 'over USB nothing resets' : 'on battery the chip resets from deep sleep'})`, out);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
