// Pausing where the VM can't (Python called from C), with JSPI (js/jspi.mjs):
// a time.sleep() inside a generator a for loop drives and inside __init__, and a
// long computation inside a generator; then a power cycle, a UART read's wait,
// and a program that prints more than the console holds.  The first program's
// own timings are right either way; what differs is whether the host keeps running meanwhile (the
// device models tick, output arrives): with JSPI the longest gap between the
// host's ticks stays around a frame, without it a sleep holds the host for
// its whole length.  Run with a Node that has JSPI (25+) to test it; with one
// that hasn't (22), it checks that nothing changed.
//   node sim_tests/jspi/test_nested_pause.mjs [build/circuitpython.wasm]
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HardwareBus } from '../../js/bus.mjs';
import { bootBuild, serialDrain, startFile } from '../../js/node-host.mjs';
import { JSPI } from '../../js/jspi.mjs';

const wasm = new WebAssembly.Module(readFileSync(process.argv[2] || 'build-standard-sdk34/circuitpython.wasm'));
const root = tempDir('jspi-');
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
// (Each within 0.15 s of its time: a sleep's wall time stretches a little on a loaded machine (one came out
// 1.7 s cumulative for 1.6, once in many runs); a sleep missed or doubled is 0.4 s off, and still fails.)
const want = [0.4, 0.8, 1.2, 1.6];
check(times.length === 4 && times.every((t, i) => Math.abs(Number(t) - want[i]) <= 0.15) && lines.includes('busy 79999800000') && lines.includes('done'),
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
    // (Until two ticks, up to 5 s: a fixed second wasn't always enough for the first on a slow machine.)
    for (const t = performance.now(); (sim.log.match(/tick/g) || []).length < 2 && performance.now() - t < 5000;) await new Promise((r) => setTimeout(r, 50));
    const before = (sim.log.match(/tick/g) || []).length;
    await sim.powerCycle();
    const at = sim.log.length;
    await new Promise((r) => setTimeout(r, 1200));
    const after = (sim.log.slice(at).match(/tick/g) || []).length;
    check(before >= 2 && after === 0 && sim.state().phase !== 'code',
        `a power cycle during a suspended sleep: ${before} ticks before; the old instance printed nothing after it (${after}), the new one is idle`);
    sim.close();
}
// A UART read that comes up short waits for the rest, up to the UART's timeout (from the last
// byte), as on a board: review finding R29.  The wait suspends the whole stack, so it needs JSPI;
// without it the read returns at once with what's waiting, as it always has, and the console
// says so once.  The device answers "ab" at once and "cd" 300 ms later.
{
    const { Simulator } = await import('../../mcp/simulator.mjs');
    writeFileSync(path.join(root, 'code.py'), `import board, busio, time
u = busio.UART(board.TX, board.RX, baudrate=9600, timeout=1)
def timed(what, n):
    t = time.monotonic_ns()
    r = u.read(n)
    print(what, r, (time.monotonic_ns() - t) // 1000000)
u.write(b"go")
timed("short", 4)
timed("nothing", 4)
u.write(b"go")
timed("two", 2)
u.timeout = 0
timed("at-once", 4)
print("uart done")
`);
    const device = {
        due: 0, bus: null,
        onUartWrite(tx, bytes, bus) { if (tx === 1) { bus.uartFeed(0, [0x61, 0x62]); this.bus = bus; this.due = performance.now() + 300; } },
        tick(now) { if (this.due && now >= this.due) { this.due = 0; this.bus.uartFeed(0, [0x63, 0x64]); } },
    };
    const sim = new Simulator({ board: null, drive: root, wasmPath: process.argv[2] || 'build-standard-sdk34/circuitpython.wasm', quiet: true,
        attach: async (bus) => { bus.addPinDevice(device); return {}; } });
    await sim.start();
    sim.runFile('/code.py', { announceEnd: false });
    const t1 = performance.now();
    while (!/uart done/.test(sim.log) && performance.now() - t1 < 15000) await new Promise((r) => setTimeout(r, 50));
    const got = {};
    for (const l of sim.log.replace(/\r/g, '').split('\n')) { const m = l.match(/^(short|nothing|two|at-once) (.*) (\d+)$/); if (m) got[m[1]] = { value: m[2], ms: Number(m[3]) }; }
    const notes = (sim.log.match(/\[sim\] UART/g) || []).length;
    const says = Object.entries(got).map(([k, v]) => `${k}: ${v.value} after ${v.ms} ms`).join('; ');
    if (JSPI) {
        check(got.short?.value === "b'abcd'" && got.short.ms >= 250 && got.short.ms < 900
            && got.nothing?.value === 'None' && got.nothing.ms >= 950 && got.nothing.ms < 1600
            && got.two?.value === "b'ab'" && got.two.ms < 200 && got['at-once']?.value === 'None' && got['at-once'].ms < 200 && notes === 0,
            `with JSPI a UART read waits for the rest, up to its timeout of 1 s: ${says}; no note on the console (${notes})`);
    } else {
        check(got.short?.value === "b'ab'" && got.short.ms < 200 && got.nothing?.value === 'None' && got.nothing.ms < 200
            && got.two?.value === "b'ab'" && got['at-once']?.value === 'None' && notes === 1,
            `without JSPI (this Node has none) a UART read returns at once with what's waiting, and the console says so once (${notes}): ${says}`);
    }
    sim.close();
}
// A program that prints more than the console's ring holds, from Python called from C (a closure: CircuitPython's own
// synthio tests print half a megabyte that way, from their helper's decorator): the rest spills, and the console's
// backpressure (a 1 us budget, port/serial.c) asks for the frame to end, which it can't there.  With JSPI the stack
// suspends instead, and each suspension must move the spill into the ring the host has just drained (port/vm_abort.c's
// wasm_suspend), or the frame stays under backpressure to its end, suspending at every check for a millisecond while no
// output moves: these 16,000 lines took 99 s and 86,606 suspensions under Node 26 before, 1.4 s and 172 after.  Every
// line must arrive, in order, either way.
{
    const { Simulator } = await import('../../mcp/simulator.mjs');
    const N = 16000;
    writeFileSync(path.join(root, 'code.py'), `def make(n):\n    def run():\n        for i in range(n):\n            print(i, 0.9653322, 0.9653322, 0.9653322, 0.9653322)\n    return run\nmake(${N})()\nprint("lots done")\n`);
    const sim = new Simulator({ board: null, drive: root, wasmPath: process.argv[2] || 'build-standard-sdk34/circuitpython.wasm', quiet: true });
    await sim.start();
    const s0 = sim._jspi?.suspensions?.() ?? 0;
    sim.runFile('/code.py', { announceEnd: false });
    const t1 = performance.now();
    while (!/lots done/.test(sim.log) && performance.now() - t1 < 60000) await new Promise((r) => setTimeout(r, 50));
    const ms = Math.round(performance.now() - t1), susp = (sim._jspi?.suspensions?.() ?? 0) - s0;
    const nums = sim.log.replace(/\r/g, '').split('\n').filter((l) => / 0\.9653322$/.test(l)).map((l) => Number(l.split(' ')[0]));
    const inOrder = nums.length === N && nums.every((v, i) => v === i);
    check(inOrder && (!JSPI || susp < 2000),
        `${N} printed lines all arrived in order (${nums.length}) in ${(ms / 1000).toFixed(1)} s` + (JSPI ? `, with ${susp} suspensions (fewer than 2,000)` : ' (no JSPI here)'));
    sim.close();
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
