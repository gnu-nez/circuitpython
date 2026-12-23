// The maths library as each chip's real port links it: MicroPython's lib/libm on the SAMD, RP2 and nRF chips (their
// mpconfigport.mk: INTERNAL_LIBM = 1), compiled here as a board compiles it (its constants single precision, as a board's gcc makes them).  The
// reference: lib/libm compiled for this computer with gcc as a board's build compiles it (-fsingle-precision-constant,
// no fused multiply-add: a Cortex-M0+), through MicroPython's REPR_C floats as CircuitPython's boards store them (each
// Python float's 2 lowest bits refilled from bits 2-3: py/obj.h), in sim_tests/libm/reference.c.  For 400 inputs, ten
// functions (sin, cos, tan, exp, log, pow, atan2, asin, atan, sqrt) bit for bit on one board of each such chip.  Before
// lib/libm here (wasi-libc's maths functions, which no board uses) the Pico 2 W gave 68 of 4,000 results another last bit.
// The MagTag (ESP32-S2) links its toolchain's picolibc 1.8.8: checked against that, built as the board's build builds it.  Needs gcc; skipped without it.
// Since CircuitPython 11 a NaN or an infinity from finite arguments is a domain error (shared-bindings/math, as
// py/modmath.c: ValueError), so where the reference gives one the program prints -------- (asin's for |x| > 64).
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
// What the board prints for a reference result: -------- for a NaN or an infinity (every input is finite), else the result.
const expect = (v) => ((parseInt(v, 16) >>> 23) & 0xff) === 0xff ? '--------' : v;
// The MagTag's: picolibc 1.8.8's maths, vendored in lib/picolibc-libm, compiled with gcc as the board's build
// compiles picolibc (its own headers, port/picolibc/picolibc.h, gcc's own __FLOAT_WORD_ORDER__; exactly SOURCES.txt),
// archived, and linked with the same driver and no -lm: a function picolibc lacked fails the link, not taken from the host.
const PL = path.join(here, '../../lib/picolibc-libm');
const gccInc = spawnSync('gcc', ['-print-file-name=include'], { encoding: 'utf8' }).stdout.trim();
const plObjs = [];
for (const [i, src] of readFileSync(path.join(PL, 'SOURCES.txt'), 'utf8').trim().split('\n').entries()) {
    const o = path.join(T, `pl${i}.o`);
    const r = spawnSync('gcc', ['-O2', '-fno-builtin', '-ffp-contract=off', '-w', '-nostdinc', '-isystem', gccInc, '-I', path.join(here, '../../port/picolibc'),
        '-I', path.join(PL, 'newlib/libc/include'), '-I', path.join(PL, 'newlib/libm/common'), '-c', path.join(PL, src), '-o', o], { encoding: 'utf8' });
    if (r.status !== 0) { check(false, `picolibc's ${src} compiles for the reference`, r.stderr.slice(0, 300)); process.exit(1); }
    plObjs.push(o);
}
spawnSync('ar', ['rcs', path.join(T, 'libpl.a'), ...plObjs]);
const ccp = spawnSync('gcc', ['-O2', '-ffp-contract=off', '-fno-builtin', '-w', '-o', path.join(T, 'refpl'), path.join(here, 'reference.c'), path.join(T, 'libpl.a')], { encoding: 'utf8' });
if (ccp.status !== 0) { check(false, 'the picolibc reference links (no -lm: every function picolibc\'s)', ccp.stderr.slice(0, 600)); process.exit(1); }
const refPl = spawnSync(path.join(T, 'refpl'), { input: inputs.join('\n') + '\n', encoding: 'utf8' }).stdout.trim().split('\n').map((l) => l.split(' '));
const program = `import math, struct
def b(v): return "%08x" % struct.unpack("<I", struct.pack("<f", v))[0]
def c(f, *a):
    try:
        return b(f(*a))
    except ValueError:
        return "--------"
s = "${inputs.join('')}"
for i in range(0, len(s), 8):
    h = s[i:i + 8]
    x = struct.unpack("<f", struct.pack("<I", int(h, 16)))[0]
    a = abs(x)
    print(c(math.sin, x), c(math.cos, x), c(math.tan, x), c(math.exp, x / 8), c(math.log, a), c(math.pow, a, 0.37), c(math.atan2, x, 1.5), c(math.asin, x / 64), c(math.atan, x), c(math.sqrt, a))
print("done")
`;
const names = ['sin', 'cos', 'tan', 'exp', 'log', 'pow', 'atan2', 'asin', 'atan', 'sqrt'];
for (const [board, chip, rr, lib] of [['adafruit_feather_rp2040_rfm', 'RP2040', ref, 'lib/libm'], ['circuitplayground_express', 'SAMD21', ref, 'lib/libm'],
    ['raspberry_pi_pico2_w', 'RP2350', ref, 'lib/libm'], ['adafruit_pyportal', 'SAMD51', ref, 'lib/libm'], ['circuitplayground_bluefruit', 'nRF52840', ref, 'lib/libm'],
    ['adafruit_magtag_2.9_grayscale', 'ESP32-S2', refPl, 'picolibc 1.8.8']]) {
    const drive = tempDir('libm-drive-');
    // (The inputs as one string, sliced 8 characters at a time: split into a 400-item list they're more than a CPX's
    // heap holds, with the memory model, as on a real CPX; and a CPX has no open() to read them from a file.)
    writeFileSync(path.join(drive, 'code.py'), program);
    const sim = new Simulator({ board, drive });
    await sim.start(); sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 120000, until: () => /(^|\n)done|Traceback/.test(sim.readConsole({ all: true })) });
    const got = sim.readConsole({ all: true }).split('\n').map((l) => l.trim()).filter((l) => /^([0-9a-f]{8}|-{8})( ([0-9a-f]{8}|-{8})){9}$/.test(l)).map((l) => l.split(' '));
    sim.close();
    const diff = names.map((_, k) => got.filter((r, i) => rr[i] && r[k] !== expect(rr[i][k])).length);
    const total = diff.reduce((a, b) => a + b, 0);
    check(got.length === rr.length && total === 0, `${board} (${chip}): the ten functions bit for bit as ${lib} on a board, 400 inputs`,
        got.length !== rr.length ? `${got.length} lines of ${rr.length}` : names.map((n, k) => diff[k] ? `${n} ${diff[k]}` : '').filter(Boolean).join(', '));
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
