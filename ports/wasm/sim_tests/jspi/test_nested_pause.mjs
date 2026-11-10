// Pausing where the VM can't (Python called from C), with JSPI (js/jspi.mjs):
// a time.sleep() inside a generator a for loop drives and inside __init__, and a
// long computation inside a generator.  The program's own timings are right
// either way; what differs is whether the host keeps running meanwhile (the
// device models tick, output arrives): with JSPI the longest gap between the
// host's ticks stays around a frame, without it a sleep holds the host for
// its whole length.  Run with a Node that has JSPI (25+) to test it; with one
// that hasn't (22), it checks that nothing changed.
//   node sim_tests/jspi/test_nested_pause.mjs [build/circuitpython.wasm]
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HardwareBus } from '../../js/bus.mjs';
import { bootBuild, serialDrain, startFile } from '../../js/node-host.mjs';
import { JSPI } from '../../js/jspi.mjs';

const wasm = new WebAssembly.Module(readFileSync(process.argv[2] || 'build-standard-sdk34/circuitpython.wasm'));
const root = mkdtempSync(path.join(os.tmpdir(), 'jspi-'));
writeFileSync(path.join(root, 'code.py'), `import time
def slow_gen():
    for i in range(3):
        time.sleep(0.4)            # in a generator a for loop drives: Python called from C
        yield i
class Slow:
    def __init__(self):
        time.sleep(0.4)            # in __init__: called from C as well
def busy_gen():
    n = 0
    for i in range(400000):        # a long computation in a generator
        n += i
    yield n
t0 = time.monotonic()
for i in slow_gen():
    print("gen", i, round(time.monotonic() - t0, 1))
Slow()
print("init", round(time.monotonic() - t0, 1))
for n in busy_gen():
    print("busy", n)
print("done")
`);
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const bus = new HardwareBus();
let lastTick = performance.now(), maxGap = 0, ticking = false;
const realTick = bus.tick.bind(bus);
bus.tick = (now) => { if (ticking) maxGap = Math.max(maxGap, now - lastTick); lastTick = now; return realTick(now); };
const { ex, jspi } = await bootBuild(wasm, { root, bus });
const drain = serialDrain(ex);
await ex.chassis_frame(Math.floor(performance.now() * 1000), 8000);   // the first frame sets up the supervisor
drain();
startFile(ex, '/code.py');
let out = '';
const t0 = performance.now();
ticking = true;
while (!/done/.test(out) && performance.now() - t0 < 20000) {
    bus.tick(performance.now());
    await ex.chassis_frame(Math.floor(performance.now() * 1000), 8000);
    out += drain();
    await new Promise((r) => setTimeout(r, 1));
}
const lines = out.replace(/\r/g, '').split('\n').filter((l) => /^(gen|init|busy|done)/.test(l));
const times = lines.filter((l) => /^(gen|init)/.test(l)).map((l) => Number(l.split(' ').pop()));
check(times.join() === '0.4,0.8,1.2,1.6' && lines.includes('busy 79999800000') && lines.includes('done'),
    `the program's own timings: ${times.join(', ')} s (a sleep in a generator thrice, then in __init__), and the long generator's sum`);
if (JSPI) {
    check(jspi.active && jspi.suspensions() > 20 && maxGap < 120,
        `with JSPI the host kept running: ${jspi.suspensions()} suspensions, the longest gap between its ticks ${Math.round(maxGap)} ms`);
} else {
    check(!jspi.active && maxGap >= 350, `without JSPI (this Node has none): as before, a sleep held the host (longest gap ${Math.round(maxGap)} ms)`);
}
// A power cycle while a frame is suspended in a sleep: the old instance's frame ends (it doesn't
// run on against the same devices), and the new instance runs.
if (JSPI) {
    const { Simulator } = await import('../../mcp/simulator.mjs');
    writeFileSync(path.join(root, 'code.py'), 'import time\ndef g():\n    while True:\n        time.sleep(0.3)\n        print("tick")\n        yield\nfor _ in g():\n    pass\n');
    const sim = new Simulator({ board: 'generic', drive: root, wasmPath: process.argv[2] || 'build-standard-sdk34/circuitpython.wasm' });
    await sim.start();
    sim.runFile('/code.py');
    await new Promise((r) => setTimeout(r, 1000));
    const before = (sim.log.match(/tick/g) || []).length;
    await sim.powerCycle();
    const at = sim.log.length;
    await new Promise((r) => setTimeout(r, 1200));
    const after = (sim.log.slice(at).match(/tick/g) || []).length;
    check(before >= 2 && after === 0 && sim.state().phase !== 'code',
        `a power cycle during a suspended sleep: ${before} ticks before; the old instance printed nothing after it (${after}), the new one is idle`);
    sim.close();
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
