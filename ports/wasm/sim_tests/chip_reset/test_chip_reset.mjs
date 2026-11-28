// A chip reset (DECISIONS D36): the firmware's memory back to its power-on image, keeping only what the chip keeps,
// by each chip family's rule as its CircuitPython port has it.  For each reset kind and board: microcontroller.cpu.
// reset_reason, sleep_memory (kept or cleared), time.monotonic() (from 0 again: every chip's timer starts again), the
// RTC (set to 2026 before the reset: an ESP32-S2 keeps its RTC domain but through the RESET button; the nRF keeps its
// offset; SAMD and RP2 start again at 2000), NVM (flash: written before, read after every kind of reset; a lazy erase
// with a flag once lost it, found by the watchdog test), and on a deep-sleep wake alarm.wake_alarm.
//   node sim_tests/chip_reset/test_chip_reset.mjs [board ...]        (from ports/wasm; the boards built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { Simulator } from '../../mcp/simulator.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got)); } };
const program = (how) => `import alarm, microcontroller, time, rtc
sm = alarm.sleep_memory
boot = sm[0]
w = alarm.wake_alarm
print("BOOT", boot, str(microcontroller.cpu.reset_reason).split(".")[-1], "wake", type(w).__name__ if w else None, "mono %.1f" % time.monotonic(), "year", time.localtime().tm_year, "nvm", microcontroller.nvm[0])
if boot == 0:
    sm[0] = 1
    microcontroller.nvm[0] = 0x5A
    rtc.RTC().datetime = time.struct_time((2026, 11, 28, 12, 0, 0, 0, -1, -1))
    time.sleep(1.5)
    ${how}
elif boot == 1:
    sm[0] = 2
    print("STAY")
    while True:
        time.sleep(0.1)
`;
const HOW = {
    software: 'microcontroller.reset()',
    watchdog: 'import watchdog\n    microcontroller.watchdog.timeout = 1\n    microcontroller.watchdog.mode = watchdog.WatchDogMode.RESET\n    time.sleep(3)',
    deep: 'alarm.exit_and_deep_sleep_until_alarms(alarm.time.TimeAlarm(monotonic_time=time.monotonic() + 2))',
    button: 'print("WAIT")\n    while True:\n        time.sleep(0.1)',
};
async function run(board, kind) {
    const drive = tempDir('chip-reset-');
    try {
        writeFileSync(path.join(drive, 'code.py'), program(HOW[kind]));
        const sim = new Simulator({ board, drive });
        await sim.start();
        if (kind === 'deep') sim.setPower('battery');
        sim.runFile('/code.py');
        const con = () => sim.readConsole({ all: true });
        if (kind === 'button') {
            await sim.waitFor({ timeoutMs: 20000, until: () => /WAIT/.test(con()) });
            sim.pressReset();                  // the board's RESET button (as the page's Reset)
        }
        await sim.waitFor({ timeoutMs: 30000, until: () => /BOOT 0[\s\S]*BOOT \d/.test(con()) });
        await new Promise((r) => setTimeout(r, 300));
        const lines = con().split('\n').filter((l) => l.startsWith('BOOT'));
        sim.close();
        const m = (lines[1] || '').match(/BOOT (\d) (\w+) wake (\w+) mono ([\d.]+) year (\d+) nvm (\d+)/);
        return m ? { boot: +m[1], reason: m[2], wake: m[3], mono: +m[4], year: +m[5], nvm: +m[6] } : { lines };
    } finally {
        rmSync(drive, { recursive: true, force: true });
    }
}
// Each chip's rule (D36): what the second boot sees.
const CASES = {
    'adafruit_magtag_2.9_grayscale': [
        ['software', { boot: 1, reason: 'SOFTWARE', year: 2026 }],
        ['watchdog', { boot: 1, reason: 'WATCHDOG', year: 2026 }],
        ['deep', { boot: 1, reason: 'DEEP_SLEEP_ALARM', wake: 'TimeAlarm', year: 2026 }],
        ['button', { boot: 0, reason: 'RESET_PIN', year: 2000 }],
    ],
    circuitplayground_bluefruit: [['software', { boot: 1, reason: 'SOFTWARE', year: 2026 }]],
    adafruit_pyportal: [['software', { boot: 1, reason: 'SOFTWARE', year: 2000 }]],
    adafruit_feather_rp2040_rfm: [['software', { boot: 1, reason: 'SOFTWARE', year: 2000 }]],
};
const boards = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CASES);
for (const board of boards) {
    for (const [kind, want] of CASES[board]) {
        const got = await run(board, kind);
        const ok = got.boot === want.boot && got.reason === want.reason && got.year === want.year && got.mono < 0.5 && got.nvm === 0x5A
            && (!want.wake || got.wake === want.wake);
        check(ok, `${board}, ${kind}: sleep_memory ${want.boot ? 'kept' : 'cleared'}, ${want.reason}, monotonic from 0, the RTC ${want.year === 2026 ? 'kept' : 'back to 2000'}${want.wake ? ', woken by a ' + want.wake : ''}, NVM kept`, got);
    }
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
