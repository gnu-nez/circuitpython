// CI's shares of the list (tools/run_tests.sh SHARD=i/n, a job each in .github/workflows/wasm-port.yml): planned with
// CI's settings (MCP_TEST, ELECTRON_DIR), every share's tests together are the whole list, each test in one share
// only; no share is longer than an even share plus the longest test (by tools/test_times.txt: the most a split that
// gives each test to the share with the least so far can be off); and a SHARD that isn't i/n with 1 <= i <= n is
// refused.  Run from ports/wasm: node sim_tests/ci/test_shares.mjs
import { spawnSync } from 'node:child_process';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const plan = (shard) => {
    const env = { ...process.env, MCP_TEST: '1', ELECTRON_DIR: process.env.ELECTRON_DIR || '/nonexistent-electron' };
    delete env.SHARD;
    if (shard) env.SHARD = shard;
    const r = spawnSync('bash', ['tools/run_tests.sh', '--plan'], { encoding: 'utf8', env });
    const tests = [];
    for (const line of r.stdout.split('\n')) {
        const m = line.match(/^ {3}(.*?)\s+(\d+) s$/);
        if (m) tests.push({ label: m[1], s: Number(m[2]) });
    }
    return { status: r.status, tests, stderr: r.stderr };
};

const all = plan(null);
const total = all.tests.reduce((a, t) => a + t.s, 0), longest = Math.max(...all.tests.map((t) => t.s));
check(all.status === 0 && all.tests.length > 100, `the whole list planned: ${all.tests.length} tests, about ${total} s`);
for (const n of [2, 3, 4]) {
    const shares = [];
    for (let i = 1; i <= n; i++) shares.push(plan(`${i}/${n}`));
    const labels = shares.flatMap((p) => p.tests.map((t) => t.label));
    const once = new Set(labels).size === labels.length;
    const same = labels.length === all.tests.length && all.tests.every((t) => labels.includes(t.label));
    const secs = shares.map((p) => p.tests.reduce((a, t) => a + t.s, 0));
    check(shares.every((p) => p.status === 0) && once && same && Math.max(...secs) <= total / n + longest,
        `${n} shares: ${shares.map((p) => p.tests.length).join(' + ')} tests, the whole list once each; about ${secs.join(', ')} s ` +
        `(at most ${Math.round(total / n + longest)}: an even share plus the longest test)`);
}
const bad = ['0/3', '4/3', '3', 'x/y'].map((s) => [s, plan(s).status]);
check(bad.every(([, st]) => st === 2), `a SHARD that isn't i/n is refused: ${bad.map(([s, st]) => `${s} exit ${st}`).join(', ')}`);
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
