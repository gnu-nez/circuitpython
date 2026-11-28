// The debug adapter (tools/dap/adapter.mjs) driven as VS Code drives it, over
// the Debug Adapter Protocol: launch, a breakpoint, the stack, scopes and
// variables, evaluate, step over, continue to the end.
//   node sim_tests/debugger/test_dap.mjs   (needs build-standard-debug: make VARIANT=standard DEBUGGER=1 BUILD=build-standard-debug)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// The debugger stops by suspending the whole WebAssembly stack (JSPI): without it, skip.
if (!(typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function')) { console.log('SKIP the debugger needs JSPI (Node.js 26 or later)'); console.log('== skipped (needs JSPI)'); process.exit(0); }

const HERE = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const drive = await tempDir('dap-');
const code = path.join(drive, 'code.py');
await writeFile(code, 'def greet(name):\n    msg = "hi " + name\n    return msg\n\nfor who in ("ada", "bob"):\n    print(greet(who))\n');

const dap = spawn(process.execPath, [path.join(HERE, '../../tools/dap/adapter.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = Buffer.alloc(0), seq = 1;
const waiting = [], messages = [];
dap.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
        const h = buf.indexOf('\r\n\r\n'); if (h < 0) break;
        const len = Number(/Content-Length: (\d+)/.exec(buf.slice(0, h).toString())[1]);
        if (buf.length < h + 4 + len) break;
        const msg = JSON.parse(buf.slice(h + 4, h + 4 + len).toString()); buf = buf.slice(h + 4 + len);
        const w = waiting.find((x) => x.match(msg));
        if (w) { waiting.splice(waiting.indexOf(w), 1); w.resolve(msg); }      // taken by a waiter
        else messages.push(msg);                                                // or kept for a later wait
    }
});
const wait = (match, ms = 10000) => {
    const seen = messages.find(match); if (seen) { messages.splice(messages.indexOf(seen), 1); return Promise.resolve(seen); }
    return new Promise((resolve, reject) => { waiting.push({ match, resolve }); setTimeout(() => reject(new Error('timeout waiting')), ms); });
};
const request = async (command, args = {}) => {
    const s = seq++;
    const body = Buffer.from(JSON.stringify({ seq: s, type: 'request', command, arguments: args }));
    dap.stdin.write(`Content-Length: ${body.length}\r\n\r\n`); dap.stdin.write(body);
    const r = await wait((m) => m.type === 'response' && m.request_seq === s);
    if (!r.success) console.log(`  ${command}: ${r.message}`);
    return r;
};
const ev = (name) => wait((m) => m.type === 'event' && m.event === name);

try {
    const init = await request('initialize', { adapterID: 'circuitpython-sim' });
    await ev('initialized');
    check(init.success && init.body.supportsConfigurationDoneRequest, 'initialize');
    // CPWASM_DAP_WASM: another debug build (a FAT one, say); by default the adapter finds build-standard-debug.
    const launch = await request('launch', { program: drive, board: 'generic', ...(process.env.CPWASM_DAP_WASM ? { wasm: process.env.CPWASM_DAP_WASM } : {}) });
    check(launch.success, 'launch the simulator (the debug build)');
    const bp = await request('setBreakpoints', { source: { path: code }, breakpoints: [{ line: 2 }] });
    check(bp.body.breakpoints?.[0]?.verified, 'set a breakpoint at code.py line 2');
    await request('configurationDone');
    const stopped = await ev('stopped');
    check(stopped.body.reason === 'breakpoint', `stopped: ${stopped.body.reason}`);
    const st = await request('stackTrace', { threadId: 1 });
    const f = st.body.stackFrames;
    check(f[0]?.name === 'greet' && f[0]?.line === 2 && f[0]?.source?.path === code && f[1]?.name === '<module>' && f[1]?.line === 6, `stack: ${f.map((x) => `${x.name}:${x.line}`).join(' < ')}`);
    const sc = await request('scopes', { frameId: 0 });
    const args = await request('variables', { variablesReference: sc.body.scopes[0].variablesReference });
    const globals = await request('variables', { variablesReference: sc.body.scopes[1].variablesReference });
    check(args.body.variables.some((v) => v.name === 'name' && v.value === "'ada'"), `Arguments: ${args.body.variables.map((v) => `${v.name}=${v.value}`).join(', ')}`);
    check(globals.body.variables.some((v) => v.name === 'who' && v.value === "'ada'") && globals.body.variables.some((v) => v.name === 'greet'), `Globals: ${globals.body.variables.map((v) => v.name).join(', ')}`);
    const e = await request('evaluate', { expression: 'name.upper()', frameId: 0 });
    check(e.body.result === "'ADA'", `evaluate name.upper() -> ${e.body.result}`);
    await request('next', { threadId: 1 });
    const s2 = await ev('stopped');
    const st2 = await request('stackTrace', { threadId: 1 });
    check(s2.body.reason === 'step' && st2.body.stackFrames[0].line === 3, `step over: line ${st2.body.stackFrames[0].line}`);
    await request('setBreakpoints', { source: { path: code }, breakpoints: [] });
    await request('continue', { threadId: 1 });
    await ev('terminated');
    const out = messages.filter((m) => m.event === 'output' && m.body.category === 'stdout').map((m) => m.body.output).join('');   // (output events are never waited for)
    check(/hi ada/.test(out) && /hi bob/.test(out), 'continue: the program runs to the end, its output as output events');
    await request('disconnect');
} catch (err) {
    check(false, `the session: ${err.message}`);
}
dap.kill();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
