// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// sim_tests/ci/test_firmware_inputs.mjs — tools/not_firmware.txt and tools/firmware_inputs.py, to which CI keys
// reusing builds (.github/workflows/wasm-port.yml, the prior job).  In this tree: the fingerprint made, and each
// pattern of the list matching a file (one that matches nothing is mistyped, or its files were moved).  In a small
// repository of its own: a change to a listed file keeps the fingerprint, a change to anything else, or to the list,
// changes it; a list that would leave out a file deciding the build is refused; --changed names the inputs changed.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = join(PORT, 'tools/firmware_inputs.py');
const LIST = join(PORT, 'tools/not_firmware.txt');
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const run = (args, cwd = PORT) => spawnSync('python3', [SCRIPT, ...args], { cwd, encoding: 'utf8' });

// This tree.
const fp = run([]);
check(fp.status === 0 && /^[0-9a-f]{64}\n$/.test(fp.stdout), `this tree's fingerprint: ${fp.stdout.trim().slice(0, 16)}... ${fp.stderr.trim()}`);
const tmp = mkdtempSync(join(tmpdir(), 'firmware-inputs-'));
try {
const patterns = readFileSync(LIST, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const unmatched = patterns.filter((p) => {
    writeFileSync(join(tmp, 'one.txt'), p + '\n');
    return run(['--patterns', join(tmp, 'one.txt'), '--not-inputs']).stdout.trim() === '';
});
check(patterns.length > 10 && unmatched.length === 0,
    `each of the list's ${patterns.length} patterns matches a file of this tree${unmatched.length ? ': not ' + unmatched.join(', ') : ''}`);

// A repository of its own: the list as it is, a page file, a C file.
const repo = join(tmp, 'repo');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: repo, encoding: 'utf8' }).trim();
const put = (path, text) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text); };
mkdirSync(repo);
git('init', '-q', '-b', 'main');
put('ports/wasm/tools/not_firmware.txt', readFileSync(LIST, 'utf8'));
put('ports/wasm/js/board.mjs', 'one\n');
put('ports/wasm/port/main.c', 'int main(void) { return 0; }\n');
put('ports/wasm/boards/b/demos/blink/code.py', 'print(1)\n');
put('ports/wasm/boards/b/mpconfigboard.mk', 'X = 1\n');
const commit = (msg) => { git('add', '-A'); git('commit', '-q', '-m', msg); return git('rev-parse', 'HEAD'); };
const fingerprint = (c) => run([c], repo).stdout.trim();
const c0 = commit('first');
put('ports/wasm/js/board.mjs', 'two\n');
put('ports/wasm/boards/b/demos/blink/code.py', 'print(2)\n');
const c1 = commit('the page and a demo');
check(fingerprint(c0) === fingerprint(c1) && fingerprint(c0).length === 64, 'the page and a demo changed: the same fingerprint');
put('ports/wasm/boards/b/mpconfigboard.mk', 'X = 2\n');
const c2 = commit("a board's settings");
check(fingerprint(c2) !== fingerprint(c1), "a board's settings changed: another fingerprint");
put('ports/wasm/port/main.c', 'int main(void) { return 1; }\n');
const c3 = commit('the C');
check(fingerprint(c3) !== fingerprint(c2), 'the C changed: another fingerprint');
put('ports/wasm/tools/not_firmware.txt', readFileSync(LIST, 'utf8') + '# a comment\n');
const c4 = commit('the list');
check(fingerprint(c4) !== fingerprint(c3), 'the list itself changed (a comment): another fingerprint');
const none = run(['--changed', c0, c1], repo);
check(none.status === 0 && /none of the 2 changed files/.test(none.stdout), `--changed between the first two: ${none.stdout.trim()}`);
const some = run(['--changed', c1, c3], repo);
check(some.status === 1 && some.stdout.trim().split('\n').join(' ') === 'ports/wasm/boards/b/mpconfigboard.mk ports/wasm/port/main.c',
    `--changed to the C's: ${some.stdout.trim().split('\n').join(', ')}`);
put('ports/wasm/tools/not_firmware.txt', 'ports/wasm/tools/**\n');
commit('a list that leaves out the tools');
const bad = run([], repo);
check(bad.status !== 0 && /decides what is built/.test(bad.stderr), `a list that would leave out tools/: refused (${bad.stderr.trim()})`);

} finally {
    rmSync(tmp, { recursive: true, force: true });       // (the runner checks the temp directory is left as it was)
}
console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
