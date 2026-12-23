// synthio.voct_to_hz and midi_to_hz bit for bit as a board computes them.  Their C (shared-module/synthio/__init__.c)
// is 8372 * powf(2.0, octave - 7): gcc on a board calls lib/libm's powf, but clang turns powf with a literal 2 into
// exp2f, wasi-libc's (found 2026-11-29 by the link audit: exp2f the one maths function a build still took from
// wasi-libc; also audiodelays' PitchShift and GranularPitchShift).  The reference: that formula compiled with gcc as a
// board compiles it, with lib/libm, through REPR_C floats (sim_tests/libm/pow2_reference.c).  voct_to_hz over its range
// (-11 to 11) and midi_to_hz for every note and between, on boards with synthio.  Needs gcc; skipped without it.
//   node sim_tests/libm/test_pow2_exact.mjs        (from ports/wasm; the boards built)
import { Simulator } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), top = path.resolve(here, '../../../..');
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   ', got); } };
if (spawnSync('gcc', ['--version']).status !== 0) { console.log('== skipped: gcc (for the reference) not found'); process.exit(0); }
const T = tempDir('pow2-exact-');
const LIBM = ['math', 'ef_sqrt', 'sf_frexp', 'sf_modf', 'sf_ldexp', 'fabsf'].map((f) => path.join(top, 'lib/libm', f + '.c'));
const cc = spawnSync('gcc', ['-O2', '-fsingle-precision-constant', '-ffp-contract=off', '-fno-builtin', '-w', '-DCIRCUITPY_FULL_BUILD=1', '-I', path.join(top, 'lib/libm'),
    '-o', path.join(T, 'ref'), path.join(here, 'pow2_reference.c'), ...LIBM, '-lm'], { encoding: 'utf8' });
if (cc.status !== 0) { console.log(cc.stderr.slice(0, 600)); check(false, 'the reference compiles', cc.status); process.exit(1); }
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const hex = (x) => { f32[0] = x; return u32[0].toString(16).padStart(8, '0'); };
const inputs = [...Array(441)].map((_, i) => hex(-11 + i * 0.05)).concat([...Array(255)].map((_, i) => hex(i / 2)));
const ref = spawnSync(path.join(T, 'ref'), { input: inputs.join('\n') + '\n', encoding: 'utf8' }).stdout.trim().split('\n').map((l) => l.split(' '));
const program = `import struct, synthio
b = lambda v: "%08x" % struct.unpack("<I", struct.pack("<f", v))[0]
for h in "${inputs.join(' ')}".split():
    x = struct.unpack("<f", struct.pack("<I", int(h, 16)))[0]
    v = synthio.voct_to_hz(x) if -11 <= x <= 11 else 0.0
    print(b(v), b(synthio.midi_to_hz(x)))
print("done")
`;
for (const board of ['raspberry_pi_pico2_w', 'adafruit_feather_rp2040_rfm', 'adafruit_pyportal']) {
    const drive = tempDir('pow2-drive-');
    writeFileSync(path.join(drive, 'code.py'), program);
    const sim = new Simulator({ board, drive });
    await sim.start(); sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 120000, until: () => /(^|\n)done|Traceback/.test(sim.readConsole({ all: true })) });
    const con = sim.readConsole({ all: true });
    sim.close();
    if (/ImportError: no module named 'synthio'/.test(con)) { console.log(`(${board}: no synthio)`); continue; }
    const got = con.split('\n').map((l) => l.trim()).filter((l) => /^[0-9a-f]{8} [0-9a-f]{8}$/.test(l)).map((l) => l.split(' '));
    const rows = inputs.map((h, i) => [h, ref[i], got[i]]);
    const vd = rows.filter(([h, r, g], i) => i < 441 && g && r[0] !== g[0]), md = rows.filter(([h, r, g]) => g && r[1] !== g[1]);
    check(got.length === ref.length && vd.length === 0 && md.length === 0, `${board}: voct_to_hz (441 values) and midi_to_hz (696) bit for bit as a board`,
        got.length !== ref.length ? `${got.length} lines of ${ref.length}` : `voct_to_hz ${vd.length} differ, midi_to_hz ${md.length}; e.g. ${(vd[0] || md[0] || []).flat().join(' ')}`);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
