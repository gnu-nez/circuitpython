// The settings stamp covers the per-object flags (FLOAT_CONST_FLAGS, D38), as a node test (test_flag_stamp.sh is the
// test: other per-object flags clean a build, the same ones leave it; 456).
//   node sim_tests/makefile/test_flag_stamp.mjs        (from ports/wasm)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const r = spawnSync('bash', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'test_flag_stamp.sh')], { stdio: 'inherit' });
process.exit(r.status ?? 1);
