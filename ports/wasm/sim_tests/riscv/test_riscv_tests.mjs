// riscv-tests on the RV32IMC interpreter (port/rv32_core.c), as one of the verification's tests: run_riscv_tests.sh with
// the official suites at a pinned commit (cloned into ~/.cache/cpwasm/riscv-tests) and the RISC-V GCC (Ubuntu's
// gcc-riscv64-unknown-elf, installed with apt when it's missing and this runs as root).  Without the compiler it says
// so as a skip, never as a pass.
//   node sim_tests/riscv/test_riscv_tests.mjs        (from ports/wasm)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PIN = '3df703cd52d5f0d8224e3c50bf03c6cb70efff98';
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const has = () => run('sh', ['-c', 'command -v riscv64-unknown-elf-gcc']).status === 0;
if (!has() && process.getuid && process.getuid() === 0) {
    run('sh', ['-c', 'apt-get update -qq && apt-get install -y -qq gcc-riscv64-unknown-elf binutils-riscv64-unknown-elf'], { stdio: 'ignore' });
}
if (!has()) {
    console.log('== skipped: riscv64-unknown-elf-gcc not installed (Ubuntu: apt-get install gcc-riscv64-unknown-elf)');
    process.exit(0);
}
const dir = path.join(os.homedir(), '.cache', 'cpwasm', 'riscv-tests');
if (!existsSync(path.join(dir, '.git'))) {
    mkdirSync(path.dirname(dir), { recursive: true });
    const c = run('git', ['clone', '-q', 'https://github.com/riscv-software-src/riscv-tests.git', dir]);
    if (c.status !== 0) { console.log('FAIL fetching riscv-tests: ' + (c.stderr || '').trim().split('\n').pop()); process.exit(1); }
}
const co = run('git', ['-C', dir, 'checkout', '-q', PIN]);
if (co.status !== 0) { console.log('FAIL riscv-tests at ' + PIN + ': ' + (co.stderr || '').trim()); process.exit(1); }
const r = run('bash', [path.join(here, 'run_riscv_tests.sh'), dir], { cwd: path.join(here, '..', '..') });
const out = (r.stdout || '') + (r.stderr || '');
const m = out.match(/riscv-tests on the RV32IMC interpreter: (\d+) passed, (\d+) failed/);
console.log(m && +m[2] === 0 && +m[1] === 101 ? `PASS riscv-tests at ${PIN.slice(0, 10)}: rv32ui and rv32um with and without C, rv32uc: ${m[1]} of 101`
    : 'FAIL riscv-tests: ' + (m ? m[0] : out.trim().split('\n').slice(-3).join(' / ')));
console.log(/the interrupt extension: all passed/.test(out) ? 'PASS PicoRV32\'s interrupt extension with ESP-IDF\'s instruction macros (test_irq)'
    : 'FAIL the interrupt extension: ' + out.split('\n').filter((l) => /irq: FAIL|FAILED/.test(l)).join(' / '));
process.exit(r.status === 0 ? 0 : 1);
