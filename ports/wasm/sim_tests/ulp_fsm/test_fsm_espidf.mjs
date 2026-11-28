// ESP-IDF's ULP-FSM hardware tests on the simulator's FSM interpreter (test_fsm_espidf.c, compiled natively with the
// host's C compiler, ESP-IDF's macros and loader vendored unchanged in espidf/), as one of the verification's tests: its
// PASS and FAIL lines passed through.  Without a C compiler it says so as a skip, never as a pass.
//   node sim_tests/ulp_fsm/test_fsm_espidf.mjs        (from ports/wasm)
import { spawnSync } from 'node:child_process';
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cc = process.env.CC || 'gcc';
if (spawnSync('sh', ['-c', `command -v ${cc}`]).status !== 0) {
    console.log(`== skipped: no C compiler (${cc}) for ESP-IDF's FSM tests`);
    process.exit(0);
}
const exe = path.join(tempDir('test-fsm-espidf-'), 'test_fsm_espidf');   // (removed when the test exits)
const c = spawnSync(cc, ['-O1', '-I', path.join(here, 'espidf'), '-o', exe, path.join(here, 'test_fsm_espidf.c'),
    path.join(here, 'espidf', 'ulp_macro.c'), path.join(here, '..', '..', 'port', 'ulp_fsm_core.c')], { encoding: 'utf8' });
if (c.status !== 0) {
    console.log('FAIL compiling ESP-IDF\'s FSM tests: ' + (c.stderr || '').split('\n').filter((l) => /error/.test(l)).slice(0, 2).join(' / '));
    process.exit(1);
}
const r = spawnSync(exe, [], { encoding: 'utf8' });
process.stdout.write(r.stdout || '');
process.exit(r.status === 0 ? 0 : 1);
