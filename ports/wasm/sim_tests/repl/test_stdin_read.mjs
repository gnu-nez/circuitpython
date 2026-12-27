// sys.stdin.read() and readline() in a running program wait for serial input, as on a board
// (supervisor/micropython.c), on a host with JSPI and on one without (jspi: false, as Node 22):
// - called straight from Python, the call pauses until all it reads has been typed (read(1),
//   read(3) typed in two parts, readline(), a text read counting characters), and Ctrl-C
//   interrupts the wait with KeyboardInterrupt;
// - called from Python that C called (a generator a for loop drives): with JSPI the whole stack
//   suspends until it's typed; without, NotImplementedError says it takes JSPI.  (On a host without
//   JSPI, Node 22, only the second run.)
//   node sim_tests/repl/test_stdin_read.mjs [build-standard-sdk34/circuitpython.wasm]
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';

const wasm = process.argv[2];
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (out !== undefined) console.log(out); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const code = `import sys
print("A?")
a = sys.stdin.read(1)
print("got1", repr(a))
print("B?")
b = sys.stdin.read(3)
print("got3", repr(b))
print("L?")
l = sys.stdin.readline()
print("gotline", repr(l))
print("U?")
u = sys.stdin.read(2)
print("gotu", repr(u), len(u))
def keys():
    while True:
        yield sys.stdin.read(1)
print("G?")
try:
    for k in keys():
        print("gen", repr(k))
        if k == "q":
            break
except NotImplementedError as e:
    print("nojspi", e)
print("C?")
try:
    sys.stdin.read(1)
except KeyboardInterrupt:
    print("interrupted")
print("done")
`;

const hostJspi = typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function';
for (const asked of hostJspi ? [true, false] : [false]) {
    const jspi = asked;
    const label = jspi ? 'with JSPI' : 'without JSPI';
    const drive = await tempDir('stdin-');
    await writeFile(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'generic', drive, jspi, ...(wasm ? { wasm } : {}) });
    await sim.start();
    const type = (s) => { for (const b of new TextEncoder().encode(s)) sim._ex.cp_serial_push(b); };
    const out = () => sim.readConsole({ all: true });
    const at = (re) => sim.waitFor({ timeoutMs: 8000, until: () => re.test(out()) || /Traceback/.test(out()) });
    sim.runFile('/code.py');

    await at(/A\?/);
    await wait(300);
    check(!/got1/.test(out()) && sim.state().phase === 'code', `${label}: sys.stdin.read(1) waits in code.py with nothing typed`, out());
    type('x');
    await at(/got1/);
    check(/got1 'x'/.test(out()), `${label}: ... and returns what's typed ('x')`, out());

    await at(/B\?/);
    type('a');
    await wait(300);
    check(!/got3/.test(out()), `${label}: sys.stdin.read(3) with one character typed still waits`, out());
    type('bc');
    await at(/got3/);
    check(/got3 'abc'/.test(out()), `${label}: ... and returns all three once they're typed ('abc')`, out());

    await at(/L\?/);
    type('hel');
    await wait(200);
    type('lo\r');
    await at(/gotline/);
    check(/gotline 'hello\\n'/.test(out()), `${label}: sys.stdin.readline() waits for the line and returns it, Enter as '\\n', unechoed`, out());
    check(!/L\?\s*\nhello/.test(out()), `${label}: ... no echo (as a board's sys.stdin)`, out());

    await at(/U\?/);
    type('é');
    await wait(200);
    check(!/gotu/.test(out()), `${label}: a text read(2) counts characters: 'é' (2 bytes) is one, so it waits`, out());
    type('z');
    await at(/gotu/);
    check(/gotu 'éz' 2/.test(out()), `${label}: ... and returns 'éz' (2 characters)`, out());

    await at(/G\?/);
    if (jspi) {
        await wait(300);
        check(!/gen/.test(out()), `${label}: a read inside a generator a for loop drives (Python called from C) waits too`, out());
        type('k');
        await at(/gen 'k'/);
        type('q');
        await at(/gen 'q'/);
        check(/gen 'k'\ngen 'q'/.test(out()), `${label}: ... the whole stack suspended until each key is typed ('k', then 'q')`, out());
    } else {
        await at(/nojspi/);
        check(/nojspi .*takes JSPI/.test(out()), `${label}: a read inside a generator raises NotImplementedError, saying it takes JSPI`, out());
    }

    await at(/C\?/);
    await wait(300);
    type('\x03');
    await at(/done/);
    check(/interrupted\ndone/.test(out()), `${label}: Ctrl-C interrupts a waiting read with KeyboardInterrupt`, out());
    check(!/Traceback/.test(out()), `${label}: no traceback`, out());
    sim.close();
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
