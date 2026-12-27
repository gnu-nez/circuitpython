// The memory model: each board's GC heap and port_malloc share its real pool (its RAM between its firmware's
// static data and its stacks, from CircuitPython 11.0.1's real firmware for it: CIRCUITPY_WASM_POOL_SIZE in its
// mpconfigboard.h), through CircuitPython's own supervisor/shared/port.c (TLSF), the VM started as main.c starts it
// (the Python stack, then an 8 KB heap, from the pool; settings.toml's CIRCUITPY_PYSTACK_SIZE and
// CIRCUITPY_HEAP_START_SIZE where the board has settings.toml) and growing as a board's.  Checked: per board, gc.mem_free()
// at start what's free plus the room to grow, as a board's (py/modgc.c: free + max_new_split), so more than the
// largest bytearray (the GC's table for it comes out of that room) and within the pool; the largest bytearray between
// 80% of the pool less the Python stack and the first area, and that remainder (the GC's own table and TLSF's size
// classes take the rest; a board's arithmetic); a bytearray the size of the pool raising MemoryError (before, a 16 MB
// one fit on the CPX); settings.toml's starting heap taking effect (its larger first area, which stays, leaves less
// for the largest bytearray); a soft reload giving the memory back; the no-limits option, kept through a chip reset.
//   node sim_tests/memory/test_memory_model.mjs        (from ports/wasm; the boards built)
import { Simulator } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   ', got); } };
const define = (board, name) => {
    const m = readFileSync(path.join(here, `../../boards/${board}/mpconfigboard.h`), 'utf8').match(new RegExp(`#define ${name} \\((\\d+)\\)|#define ${name} (\\d+)`));
    return m ? Number(m[1] || m[2]) : null;
};
const probe = `import gc
gc.collect()
print("START", gc.mem_free())
lo, hi = 0, 16 * 1024 * 1024
while hi - lo > 256:
    mid = (lo + hi) // 2
    try:
        b = bytearray(mid)
        del b
        lo = mid
    except MemoryError:
        hi = mid
    gc.collect()
print("LARGEST", lo)
try:
    b = bytearray(POOL)
    print("POOL fits")
except MemoryError:
    print("POOL MemoryError")
print("done")
`;
async function run(board, files, runs = 1) {
    const drive = tempDir('memmodel-');
    for (const [n, c] of Object.entries(files)) writeFileSync(path.join(drive, n), c);
    const sim = new Simulator({ board, drive });
    await sim.start();
    const outs = [];
    for (let i = 0; i < runs; i++) {
        sim.runFile('/code.py');
        await sim.waitFor({ timeoutMs: 90000, until: () => (sim.readConsole({ all: true }).match(/(^|\n)done/g) || []).length > i || /Traceback/.test(sim.readConsole({ all: true })) });
    }
    const out = sim.readConsole({ all: true });
    sim.close();
    for (const part of out.split(/\ndone/).slice(0, runs)) outs.push({ start: Number((part.match(/START (\d+)/) || [])[1]), largest: Number((part.match(/LARGEST (\d+)/) || [])[1]), pool: (part.match(/POOL (fits|MemoryError)/) || [])[1] });
    return outs;
}
const largestOf = {};
for (const board of ['circuitplayground_express', 'adafruit_pyportal', 'adafruit_feather_rp2040_rfm', 'raspberry_pi_pico2_w', 'raspberry_pi_pico2', 'circuitplayground_bluefruit', 'pimoroni_galactic_unicorn']) {
    const pool = define(board, 'CIRCUITPY_WASM_POOL_SIZE'), pystack = define(board, 'CIRCUITPY_PYSTACK_SIZE') || 2048;
    const [r] = await run(board, { 'code.py': probe.replace('POOL', String(pool)) });
    const room = pool - pystack - 8192;
    largestOf[board] = r.largest;
    check(r.start > r.largest && r.start <= pool, `${board}: gc.mem_free() at start (${r.start}) counts the room to grow: more than the largest bytearray (${r.largest}), within the pool (${pool})`, r);
    check(r.largest >= 0.8 * room && r.largest <= room, `${board}: the largest bytearray (${r.largest}) between 80% of the pool's remainder and the remainder (${room})`, r);
    check(r.pool === 'MemoryError', `${board}: a bytearray the size of the pool (${pool}) raises MemoryError`, r);
}
// settings.toml's CIRCUITPY_HEAP_START_SIZE (main.c's _allocate_memory), on a board with settings.toml.
{
    const pool = define('raspberry_pi_pico2_w', 'CIRCUITPY_WASM_POOL_SIZE');
    const [r] = await run('raspberry_pi_pico2_w', { 'settings.toml': 'CIRCUITPY_HEAP_START_SIZE = 65536\n', 'code.py': probe.replace('POOL', String(pool)) });
    const less = largestOf.raspberry_pi_pico2_w - r.largest;
    check(less > 40000 && less < 65536, `raspberry_pi_pico2_w: settings.toml's CIRCUITPY_HEAP_START_SIZE = 65536 starts the heap there: its first area, which stays, leaves ${less} bytes less for the largest bytearray (${r.largest}; 8 KB start: ${largestOf.raspberry_pi_pico2_w})`, r);
}
// A soft reload gives the VM's memory back (stop_mp: gc_deinit, then the heap and the Python stack to the pool).
{
    const pool = define('adafruit_feather_rp2040_rfm', 'CIRCUITPY_WASM_POOL_SIZE');
    const rs = await run('adafruit_feather_rp2040_rfm', { 'code.py': probe.replace('POOL', String(pool)) }, 2);
    check(rs.length === 2 && rs[0].largest > 0 && rs[0].largest === rs[1].largest, `adafruit_feather_rp2040_rfm: a second run reaches the same largest bytearray (${rs.map((x) => x.largest).join(', ')}): the memory given back`, rs);
}
// The no-limits option (not board-like, for testing): the CPX takes 1 MB with it and not without.
// Set while running (as the page's memory select), it's kept through a chip reset: the reset restores the power-on
// image, taken at boot with the board's memory, and the host sets the option again.
for (const memory of ['unlimited', 'board']) {
    const drive = tempDir('memunl-');
    writeFileSync(path.join(drive, 'code.py'), 'try:\n    b = bytearray(1000000)\n    print("UNL fits")\nexcept MemoryError:\n    print("UNL MemoryError")\n');
    const sim = new Simulator({ board: 'circuitplayground_express', drive });     // booted with the board's memory
    await sim.start();
    sim.setMemory(memory);                 // changed while running
    sim.runFile('/code.py');               // (start doesn't run it; a chip reset does, below)
    const runs = () => (sim.readConsole({ all: true }).match(/UNL (fits|MemoryError)/g) || []);
    await sim.waitFor({ timeoutMs: 30000, until: () => runs().length >= 1 });
    sim.pressReset();                      // a chip reset, then code.py again
    await sim.waitFor({ timeoutMs: 30000, until: () => runs().length >= 2 });
    const r = runs();
    sim.close();
    const want = memory === 'unlimited' ? 'UNL fits' : 'UNL MemoryError';
    check(r.length >= 2 && r[0] === want && r[1] === want, `circuitplayground_express, memory '${memory}' set while running: a 1 MB bytearray ${memory === 'unlimited' ? 'fits' : 'raises MemoryError'}, before and after a chip reset (${r.join(', ')})`, r);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
