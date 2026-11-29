// The maths library as each chip's real port links it: MicroPython's lib/libm on the SAMD, RP2 and nRF chips (their
// mpconfigport.mk: INTERNAL_LIBM = 1), compiled here as a board compiles it (D38's single-precision constants).  The
// reference: lib/libm compiled for this computer with gcc as a board's build compiles it (-fsingle-precision-constant,
// no fused multiply-add: a Cortex-M0+), through MicroPython's REPR_C floats as CircuitPython's boards store them (each
// Python float's 2 lowest bits refilled from bits 2-3: py/obj.h), in sim_tests/libm/reference.c.  For 400 inputs, ten
// functions (sin, cos, tan, exp, log, pow, atan2, asin, atan, sqrt) bit for bit on one board of each such chip.  Before
// lib/libm here (wasi-libc's maths functions, which no board uses) the Pico 2 W gave 68 of 4,000 results another last bit.
// (The MagTag's ESP32-S2 links its toolchain's picolibc, ESP-IDF 6.0's: not this test's.)  Needs gcc; skipped without it.
//   node sim_tests/libm/test_libm_exact.mjs        (from ports/wasm; the boards built)
import { Simulator } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), top = path.resolve(here, '../../../..');
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   ', got); } };
if (spawnSync('gcc', ['--version']).status !== 0) { console.log('== skipped: gcc (for the reference) not found'); process.exit(0); }
const T = tempDir('libm-exact-');
const LIBM = ['math', 'roundf', 'fabsf', 'fmodf', 'nearbyintf', 'ef_sqrt', 'kf_rem_pio2', 'kf_sin', 'kf_cos', 'kf_tan', 'ef_rem_pio2',
    'sf_sin', 'sf_cos', 'sf_tan', 'sf_frexp', 'sf_modf', 'sf_ldexp', 'asinfacosf', 'atanf', 'atan2f'].map((f) => path.join(top, 'lib/libm', f + '.c'));
// (CIRCUITPY_FULL_BUILD=1: every simulated board is a full build, as the real ones; lib/libm's argument reduction differs.)
const cc = spawnSync('gcc', ['-O2', '-fsingle-precision-constant', '-ffp-contract=off', '-fno-builtin', '-w', '-DCIRCUITPY_FULL_BUILD=1', '-I', path.join(top, 'lib/libm'),
    '-o', path.join(T, 'ref'), path.join(here, 'reference.c'), ...LIBM, '-lm'], { encoding: 'utf8' });
if (cc.status !== 0) { console.log(cc.stderr.slice(0, 600)); check(false, 'the reference compiles', cc.status); process.exit(1); }
// 400 inputs, the same every run: 250 in [-100, 100), 100 in [-4, 4), 50 multiples of pi/4.
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const hex = (x) => { f32[0] = x; return u32[0].toString(16).padStart(8, '0'); };
const inputs = [...Array(250)].map(() => hex(rnd() * 200 - 100)).concat([...Array(100)].map(() => hex(rnd() * 8 - 4)), [...Array(50)].map((_, k) => hex((k + 1) * Math.PI / 4)));
const ref = spawnSync(path.join(T, 'ref'), { input: inputs.join('\n') + '\n', encoding: 'utf8' }).stdout.trim().split('\n').map((l) => l.split(' '));
const nan = (v) => /^[7f]fc00000$/.test(v);
const program = `import math, struct
def b(v): return "%08x" % struct.unpack("<I", struct.pack("<f", v))[0]
for h in "${inputs.join(' ')}".split():
    x = struct.unpack("<f", struct.pack("<I", int(h, 16)))[0]
    a = abs(x)
    print(" ".join(b(v) for v in (math.sin(x), math.cos(x), math.tan(x), math.exp(x / 8), math.log(a), math.pow(a, 0.37), math.atan2(x, 1.5), math.asin(x / 64), math.atan(x), math.sqrt(a))))
print("done")
`;
const names = ['sin', 'cos', 'tan', 'exp', 'log', 'pow', 'atan2', 'asin', 'atan', 'sqrt'];
for (const [board, chip] of [['adafruit_feather_rp2040_rfm', 'RP2040'], ['circuitplayground_express', 'SAMD21'], ['raspberry_pi_pico2_w', 'RP2350'],
    ['adafruit_pyportal', 'SAMD51'], ['circuitplayground_bluefruit', 'nRF52840']]) {
    const drive = tempDir('libm-drive-');
    writeFileSync(path.join(drive, 'code.py'), program);
    const sim = new Simulator({ board, drive });
    await sim.start(); sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 120000, until: () => /(^|\n)done|Traceback/.test(sim.readConsole({ all: true })) });
    const got = sim.readConsole({ all: true }).split('\n').map((l) => l.trim()).filter((l) => /^[0-9a-f]{8}( [0-9a-f]{8}){9}$/.test(l)).map((l) => l.split(' '));
    sim.close();
    const diff = names.map((_, k) => got.filter((r, i) => ref[i] && r[k] !== ref[i][k] && !(nan(r[k]) && nan(ref[i][k]))).length);
    const total = diff.reduce((a, b) => a + b, 0);
    check(got.length === ref.length && total === 0, `${board} (${chip}): the ten functions bit for bit as lib/libm on a board, 400 inputs`,
        got.length !== ref.length ? `${got.length} lines of ${ref.length}` : names.map((n, k) => diff[k] ? `${n} ${diff[k]}` : '').filter(Boolean).join(', '));
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
