// The fidelity gate (tools/fidelity_gate.py) as one of the verification's tests: each simulated board against
// its real CircuitPython firmware, every difference accepted in sim_tests/fidelity/accepted.txt with a reason.
// Its PASS and FAIL lines are one per board.   node sim_tests/fidelity/test_fidelity.mjs   (from ports/wasm, the boards built)
import { spawnSync } from 'node:child_process';
const r = spawnSync('python3', ['tools/fidelity_gate.py', ...process.argv.slice(2)], { encoding: 'utf8', maxBuffer: 1 << 24 });
process.stdout.write(r.stdout + r.stderr);
process.exit(r.status ?? 1);
