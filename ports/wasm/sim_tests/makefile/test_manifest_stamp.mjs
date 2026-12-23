// The manifests' stamp, as a node test (test_manifest_stamp.sh is the test: make reading the Makefile with a changed
// manifest removes the frozen content, an unchanged one leaves it; a bug in CircuitPython's tools/makemanifest.py, in 10.3.2 and 11.0.1).
//   node sim_tests/makefile/test_manifest_stamp.mjs        (from ports/wasm)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const r = spawnSync('bash', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'test_manifest_stamp.sh')], { stdio: 'inherit' });
process.exit(r.status ?? 1);
