// CircuitPython's own synthio, audiofilter, audiotap and hmac tests (tests/circuitpython, their helpers from
// tests/testlib in the drive's /lib) on the port's test board (the generic browser build: all of CircuitPython's
// audio, its test functions and 14 synthio channels, as CircuitPython's Unix coverage build), each output against the
// same test run on CircuitPython's own Unix coverage port in single precision (sim_tests/upstream/reference, made by
// tools/make_upstream_reference.sh; hmac's from its own .exp, the Unix build having no hmac).  Numbers agree to one
// 16-bit audio step (1/32768 of full scale, or of the value where it's bigger): single-precision sums rounded to
// 16-bit samples can land one step apart on two compilers.  Everything else exactly.  Left out: synthio_biquad (one
// window of 64 follows sin/cos's last bit, which maths libraries differ in; a board's newlib too),
// audiofilter_distortion_antialias (new in 11: aliasing in whole decibels from an FFT and a log, one at a rounding
// edge, -49 here and -50 on the Unix build), audiofilter_filter_biquads and audiofilter_filter_stereo_biquads (they
// run since 11, where 10.3.2's code wanted a tuple, but their outputs are 102,400 lines each, 877 KB of references
// gzipped: more than the generic suite's drive takes, which holds sim_tests as staged).
//   node sim_tests/upstream/test_synthio_upstream.mjs [build]     (from ports/wasm; default build-browser-sdk34)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, copyFileSync, readdirSync, readFileSync } from 'node:fs';

const here = path.dirname(new URL(import.meta.url).pathname), port = path.resolve(here, '../..'), top = path.resolve(port, '../..');
const build = process.argv[2] || 'build-browser-sdk34';
const drive = tempDir('synthio-upstream-');
mkdirSync(path.join(drive, 'lib'));
for (const f of readdirSync(path.join(top, 'tests/testlib'))) if (f.endsWith('.py')) copyFileSync(path.join(top, 'tests/testlib', f), path.join(drive, 'lib', f));
const STEP = 1 / 32768;
const tokens = (line) => line.match(/[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?|\S/g) || [];
function compare(out, ref) {
    const a = out.split('\n'), b = ref.split('\n');
    if (a.length !== b.length) return `${a.length} lines, the reference ${b.length}`;
    for (let i = 0; i < a.length; i++) {
        const x = tokens(a[i]), y = tokens(b[i]);
        if (x.length !== y.length) return `line ${i + 1}: ${a[i].slice(0, 60)} | ${b[i].slice(0, 60)}`;
        for (let k = 0; k < x.length; k++) {
            const p = Number(x[k]), q = Number(y[k]);
            if (Number.isNaN(p) || Number.isNaN(q)) { if (x[k] !== y[k]) return `line ${i + 1}: ${x[k]} | ${y[k]}`; continue; }
            if (Math.abs(p - q) > STEP * Math.max(1, Math.abs(q)) * 1.05) return `line ${i + 1}: ${x[k]} | ${y[k]}`;
        }
    }
    return null;
}
const clean = (s) => s.replace(/\r/g, '').split('\n').filter((l) => !l.startsWith('[runner]')).join('\n').replace(/\n+$/, '');
let failed = 0, n = 0;
for (const ref of readdirSync(path.join(here, 'reference')).sort()) {
    const t = ref.replace(/\.out\.gz$/, '');
    copyFileSync(path.join(top, 'tests/circuitpython', `${t}.py`), path.join(drive, `${t}.py`));
    const r = spawnSync('node', [path.join(port, 'sim_tests/run_py.mjs'), '--root', drive, path.join(port, build, 'circuitpython.wasm'), `/${t}.py`],
        { encoding: 'utf8', maxBuffer: 1 << 26, cwd: port });
    const why = compare(clean(r.stdout), clean(gunzipSync(readFileSync(path.join(here, 'reference', ref))).toString()));
    n++;
    console.log(`${why ? 'FAIL' : 'PASS'} ${t}${why ? `: ${why}` : ''}`);
    if (why) failed++;
}
console.log(failed ? `== FAILED (${failed} of ${n})` : `== all passed (${n}; 0 failed)`);
process.exit(failed ? 1 : 0);
