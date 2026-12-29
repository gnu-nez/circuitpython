// The network modules a program imports on the Wi-Fi boards (the stand-ins in modules/network_sim: wifi, socketpool,
// ssl, ipaddress, mdns) against CircuitPython 11.0.1's own: net_api_probe.py, which runs unchanged on a real board,
// prints each module's and object's names, values, and the messages of refusals made before the radio acts; its output
// on each board is compared with net_api_probe.<board>.txt, written from CircuitPython's sources (shared-bindings and
// each port's common-hal: the MagTag's ESP32-S2, the Pico 2 W's CYW43).  The imports' heap is checked separately
// (the stand-ins take some; CircuitPython's own modules, in flash, none).  A board not built is skipped.
//   node sim_tests/net/test_net_api.mjs [board ...]        (from ports/wasm)
import { tempDir } from '../tmpdir.mjs';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { Simulator, findBuild } from '../../mcp/simulator.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ARGS = process.argv.slice(2);
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };

const probe = await readFile(path.join(HERE, 'net_api_probe.py'), 'utf8');
for (const board of ARGS.length ? ARGS : ['adafruit_magtag_2.9_grayscale', 'raspberry_pi_pico2_w']) {
    if (!ARGS.length && !await findBuild(board)) { console.log(`SKIP ${board}: not built`); continue; }
    const drive = await tempDir('net-api-');
    await writeFile(path.join(drive, 'code.py'), probe);
    const sim = new Simulator({ board, drive });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 120000, until: () => /\ndone\r?\n|Traceback/.test(sim.readConsole({ all: true })) });
    const console_ = sim.readConsole({ all: true });
    sim.close();
    const lines = console_.replace(/\r/g, '').split('\n');
    const start = lines.findIndex((l) => l.startsWith('heap taken by the imports:'));
    const end = lines.indexOf('done');
    check(start >= 0 && end > start, `${board}: the probe runs to its end`, console_);
    if (start < 0 || end < start) continue;
    const heap = Number(lines[start].split(':')[1]);
    check(heap > 0 && heap < 12000, `${board}: the stand-ins' imports take ${heap} bytes of heap (under 12 KB)`, lines[start]);
    const got = lines.slice(start + 1, end + 1);
    const want = (await readFile(path.join(HERE, `net_api_probe.${board}.txt`), 'utf8')).replace(/\r/g, '').split('\n').filter(Boolean);
    const diff = [];
    for (let i = 0; i < Math.max(got.length, want.length); i++) {
        if (got[i] !== want[i]) diff.push(`line ${i + 1}:\n  want ${want[i]}\n  got  ${got[i]}`);
    }
    check(!diff.length, `${board}: names, values and messages as CircuitPython 11.0.1's (${want.length} lines)`, diff.slice(0, 8).join('\n'));
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
