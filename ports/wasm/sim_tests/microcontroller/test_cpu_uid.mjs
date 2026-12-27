// microcontroller.cpu.uid as each real chip gives it (CircuitPython's ports: COMMON_HAL_MCU_PROCESSOR_UID_LENGTH):
// 16 bytes on SAMD, 8 on RP2 and the nRF, 6 on an ESP32-S2, where it's the base MAC (the Wi-Fi station MAC's bytes);
// stable from boot to boot (a chip's never changes), different between boards, and on the MagTag equal to its Wi-Fi MAC
// and following a run's own MAC (the MCP gives each simulated board one).  Never the host's.
//   node sim_tests/microcontroller/test_cpu_uid.mjs        (from ports/wasm; the boards built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { Simulator } from '../../mcp/simulator.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got)); } };
async function run(board, { mac = null, wifi = false } = {}) {
    const drive = tempDir('uid-');
    writeFileSync(path.join(drive, 'code.py'), 'import microcontroller\nprint("uid", bytes(microcontroller.cpu.uid).hex())\n'
        + (wifi ? 'import wifi\nprint("mac", bytes(wifi.radio.mac_address).hex())\n' : '') + 'print("done")\n');
    const sim = new Simulator({ board, drive, mac });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return { uid: (out.match(/uid ([0-9a-f]*)/) || [])[1], mac: (out.match(/mac ([0-9a-f]*)/) || [])[1], out };
}
const lengths = { circuitplayground_express: 16, adafruit_pyportal: 16, raspberry_pi_pico2_w: 8, raspberry_pi_pico2: 8, pimoroni_galactic_unicorn: 8,
    adafruit_feather_rp2040_rfm: 8, circuitplayground_bluefruit: 8, 'adafruit_magtag_2.9_grayscale': 6 };
const seen = {};
for (const [board, n] of Object.entries(lengths)) {
    const a = await run(board);
    const b = await run(board);
    check(a.uid && a.uid.length === 2 * n, `${board}: uid is ${n} bytes, as the real chip's`, a);
    check(a.uid === b.uid, `${board}: the same from boot to boot`, [a.uid, b.uid]);
    check(a.uid && !/^0+$/.test(a.uid), `${board}: not all zeros`, a.uid);
    seen[board] = a.uid;
}
check(new Set(Object.values(seen)).size === Object.keys(seen).length, 'every board a different uid', seen);
const mt = await run('adafruit_magtag_2.9_grayscale', { wifi: true });
check(mt.uid === '7cdfa1005e01' && mt.mac === mt.uid, "the MagTag: uid is the base MAC, the Wi-Fi station MAC's bytes (7cdfa1005e01)", mt);
const mt2 = await run('adafruit_magtag_2.9_grayscale', { wifi: true, mac: '7c:df:a1:00:5e:02' });
check(mt2.uid === '7cdfa1005e02' && mt2.mac === mt2.uid, "the MagTag with this run's own MAC: uid and Wi-Fi MAC both follow it", mt2);
const p1 = await run('raspberry_pi_pico2_w');
const p2 = await run('raspberry_pi_pico2_w', { mac: '28:cd:c1:00:5e:02' });
check(p1.uid !== p2.uid && p2.uid.length === 16, 'two Pico 2 Ws with their own MACs: two uids, as two chips', [p1.uid, p2.uid]);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
