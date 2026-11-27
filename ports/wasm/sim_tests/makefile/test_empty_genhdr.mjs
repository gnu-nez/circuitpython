// An empty generated header removed when make reads the Makefile, as a node test (test_empty_genhdr.sh is the test:
// an interrupted build leaves one, newer than its inputs, which make would trust).
//   node sim_tests/makefile/test_empty_genhdr.mjs        (from ports/wasm)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const r = spawnSync('bash', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'test_empty_genhdr.sh')], { stdio: 'inherit' });
process.exit(r.status ?? 1);
