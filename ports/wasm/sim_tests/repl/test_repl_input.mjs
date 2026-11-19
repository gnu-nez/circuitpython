// The REPL, boot.py and input() on the pause mechanism code.py uses
// (port/port_step.c run_resumable, supervisor/micropython.c, the
// MICROPY_PORT_REPL_EXECUTE hook in shared/runtime/pyexec.c):
// - input() in code.py waits (the board stays in code.py) until a whole line is
//   typed, with backspace editing, then returns it, echoed;
// - at the prompt, time.sleep() pauses rather than blocks, input() waits for a
//   line, Ctrl-C stops a long loop with KeyboardInterrupt, and compound
//   statements, continuation lines, errors, expression values and paste mode
//   work as before;
// - boot.py runs once after the chip starts, before the first program, in a VM
//   of its own, sleeping across frames; not before the next run;
// - boot_out.txt is written at each boot as CircuitPython writes it (the
//   version, Board ID, UID, then "boot.py output:" and its output, CR LF),
//   not rewritten when unchanged, written without a boot.py too, and cut at
//   512 bytes.
//   node sim_tests/repl/test_repl_input.mjs [build-standard-sdk34/circuitpython.wasm]
import { mkdtemp, writeFile, readFile, stat, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';

const wasm = process.argv[2];
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const drive = await mkdtemp(path.join(os.tmpdir(), 'repl-'));
await writeFile(path.join(drive, 'code.py'), 'name = input("Name? ")\nprint("Hello", name)\nn = input("Number? ")\nprint("double", int(n) * 2)\n');
await writeFile(path.join(drive, 'boot.py'), 'import time\nprint("boot.py starts")\ntime.sleep(0.3)\nboot_value = 42\nprint("boot.py done")\n');
// A FAT build's drive is the board's, not the folder: boards that share a drive share an image
// (a normal build ignores driveImage, its drive being the folder).
const img1 = drive + '.img', img2Of = (d) => d + '.img';
const sim = new Simulator({ board: 'generic', drive, driveImage: img1, ...(wasm ? { wasm } : {}) });
await sim.start();
const type = (s) => { for (const b of new TextEncoder().encode(s)) sim._ex.cp_serial_push(b); };
const lines = (n) => sim.readConsole().trim().split('\n').slice(-n);

// boot.py, then code.py with input().
const t0 = Date.now();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 5000, until: () => /Name\? /.test(sim.log) });
await wait(300);
const waiting = sim.state().phase;
type('Adx\b'); await wait(150); type('a\r');
await sim.waitFor({ timeoutMs: 5000, until: () => /Number\? /.test(sim.log) });
type('21\r');
await sim.waitFor({ timeoutMs: 5000, until: () => /Code done/.test(sim.log) });
const first = sim.readConsole({ all: true });
check(/boot\.py starts\nboot\.py done\n/.test(first) && Date.now() - t0 >= 300, 'boot.py runs first after the chip starts, its time.sleep(0.3) paused across frames');
check(waiting === 'code' && /Name\? Ada\nHello Ada\nNumber\? 21\ndouble 42/.test(first),
    `input() in code.py waits in code.py until a line is typed (backspace edits it), then returns it, echoed: ${JSON.stringify(first.match(/Name[\s\S]*?double \d+/)?.[0])}`);
sim.readConsole();
// As the computer writes it over USB (the drive folder, and the drive itself in a FAT build).
await sim.writeDriveFile('code.py', 'print("code.py, boot_value seen:", "boot_value" in globals())\n');
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 5000, until: () => (sim.log.match(/Code done/g) || []).length >= 2 });
const second = sim.readConsole();
check(!/boot\.py/.test(second) && /boot_value seen: False/.test(second), 'boot.py doesn\'t run before the next program, and its VM was its own (boot_value not seen)');

// boot_out.txt.
const bootOut = (await sim.readDrive('boot_out.txt')).toString('utf8');
const fatBuild = Boolean(sim.fat);
if (fatBuild) await sim.saveDriveImage();      // the next board on this drive starts from it
check(/^Adafruit CircuitPython \S+ on \S+; .+\r\nBoard ID:wasm_wasi\r\nUID:[0-9A-F]{32}\r\nboot\.py output:\r\nboot\.py starts\r\nboot\.py done\r\n$/.test(bootOut),
    `boot_out.txt as CircuitPython writes it: ${JSON.stringify(bootOut.replace(/^Adafruit CircuitPython [^;]+;/, 'Adafruit CircuitPython …;'))}`);
// Not rewritten when unchanged: the folder file's time, or (FAT) the whole image the same.
const before = fatBuild ? await readFile(img1) : (await stat(path.join(drive, 'boot_out.txt'))).mtimeMs;
{
    const again = new Simulator({ board: 'generic', drive, driveImage: img1, ...(wasm ? { wasm } : {}) });
    await again.start();
    again.runFile('/code.py');
    await again.waitFor({ timeoutMs: 5000, until: () => /Code done/.test(again.log) });
    again.close();
}
const unchanged = fatBuild ? Buffer.compare(await readFile(img1), before) === 0 : (await stat(path.join(drive, 'boot_out.txt'))).mtimeMs === before;
const drive2 = await mkdtemp(path.join(os.tmpdir(), 'boot-'));
await writeFile(path.join(drive2, 'code.py'), 'print("hi")\n');
await writeFile(path.join(drive2, 'boot.py'), 'for i in range(40):\n    print("line", i, "of boot.py output")\n');
{
    const long = new Simulator({ board: 'generic', drive: drive2, driveImage: img2Of(drive2), ...(wasm ? { wasm } : {}) });
    await long.start();
    long.runFile('/code.py');
    await long.waitFor({ timeoutMs: 5000, until: () => /Code done/.test(long.log) });
    var cut = (await long.readDrive('boot_out.txt')).toString('utf8');
    await long.removeDrive('boot.py'); await long.removeDrive('boot_out.txt');
    long.close();
}
{
    const none = new Simulator({ board: 'generic', drive: drive2, driveImage: img2Of(drive2), ...(wasm ? { wasm } : {}) });
    await none.start();
    none.runFile('/code.py');
    await none.waitFor({ timeoutMs: 5000, until: () => /Code done/.test(none.log) });
    var noBoot = (await none.readDrive('boot_out.txt')).toString('utf8');
    none.close();
}
check(unchanged && cut.length === 512 && /\[truncated due to length\]\n$/.test(cut) && /^Adafruit CircuitPython .*\r\nBoard ID:wasm_wasi\r\nUID:[0-9A-F]{32}\r\n$/.test(noBoot),
    `boot_out.txt not rewritten when unchanged (${unchanged}), cut at 512 bytes with "[truncated due to length]" (${cut.length}), and written with no boot.py (the version lines only)`);

// The REPL.
const t1 = Date.now();
sim.replLine('import time; t = time.monotonic(); time.sleep(1); print("slept", round(time.monotonic() - t, 1))');
await wait(400);
const sleeping = sim.state().phase;
await sim.waitFor({ timeoutMs: 6000, pattern: /slept[\s\S]*>>> $/ });
check(sleeping === 'repl' && /slept 1\.[01]/.test(lines(2).join('\n'))   /* (a tenth long is load; short would be wrong) */ && Date.now() - t1 < 3000, `time.sleep(1) at the prompt pauses (the board stays responsive), then the prompt: ${JSON.stringify(lines(0))}`);
sim.replLine('x = input("? "); print("got", x)');
await wait(300);
type('hello\r');
await sim.waitFor({ timeoutMs: 3000, pattern: /got hello[\s\S]*>>> $/ });
check(/\? hello\ngot hello\n>>>/.test(sim.readConsole()), 'input() at the prompt waits for a line');
sim.replLine('while True: pass');
sim.replLine('');
await wait(400);
type('\x03');
await sim.waitFor({ timeoutMs: 3000, pattern: /KeyboardInterrupt[\s\S]*>>> $/ });
check(/KeyboardInterrupt: \n>>>/.test(sim.readConsole()), 'Ctrl-C stops a loop at the prompt with KeyboardInterrupt, then the prompt');
sim.replLine('for i in range(3):'); sim.replLine('    print(i)'); sim.replLine('');
await sim.waitFor({ timeoutMs: 3000, pattern: /2\s*\n>>> $/ });
const compound = sim.readConsole();
sim.replLine('1/0');
await sim.waitFor({ timeoutMs: 3000, pattern: /ZeroDivisionError[\s\S]*>>> $/ });
const error = sim.readConsole();
sim.replLine('print(1'); await sim.waitFor({ timeoutMs: 3000, pattern: /\.\.\. $/ }); sim.replLine(')');
await sim.waitFor({ timeoutMs: 3000, pattern: /1\s*\n>>> $/ });
sim.replLine('2 + 3');
await sim.waitFor({ timeoutMs: 3000, pattern: /5\s*\n>>> $/ });
const values = sim.readConsole();
check(/0\n1\n2\n>>>/.test(compound) && /ZeroDivisionError: division by zero\n>>>/.test(error) && /\n1\n>>> 2 \+ 3\n5\n>>>/.test(values),
    'a compound statement, an error, a continuation line and an expression\'s value');
type('\x05'); await wait(100); type('a = 6\rprint(a * 7)\r'); await wait(100); type('\x04');
await sim.waitFor({ timeoutMs: 3000, pattern: /42\s*\n>>> $/ });
check(/42\n>>>/.test(sim.readConsole()), 'paste mode (Ctrl-E ... Ctrl-D) runs the pasted lines');
// A long session: each statement's frame comes off the Python stack when it ends (review finding
// R26: they stayed, and after about 256 statements the 8 KiB stack was full: the prompt gave
// SyntaxError or "name too long" for anything typed, then stopped answering).
{
    let n = 0, bad = '';
    for (; n < 400 && !bad; n++) {
        const from = sim.log.length;
        sim.replLine(`a = ${n}`);
        if (!(await sim.waitFor({ timeoutMs: 3000, from, pattern: /\n>>> $/ }))) bad = 'no prompt';
        else if (/Error/.test(sim.log.slice(from))) bad = sim.log.slice(from).trim().split('\n').slice(-2, -1)[0];
    }
    const from = sim.log.length;
    sim.replLine('print("a is", a)');
    await sim.waitFor({ timeoutMs: 3000, from, pattern: /a is \d+\n>>> $/ });
    check(!bad && /a is 399\n>>> $/.test(sim.log.slice(from)), `400 statements at the prompt all run${bad ? ` (statement ${n} failed: ${bad})` : ''}`);
    sim.readConsole();
}
// A statement paused in a sleep when the board restarts goes with the rest (review finding R27:
// it stayed "busy", so the prompt didn't answer until its sleep was over, and then it carried
// on; after a reset or a new run, on a heap that no longer held it).
{
    const dropped = 'import time; time.sleep(2); print("the dropped statement " + "went on")';
    const answers = async (what) => {
        const from = sim.log.length;
        sim.replLine(`print("after ${what}", 6 * 7)`);
        return sim.waitFor({ timeoutMs: 1000, from, pattern: new RegExp(`after ${what} 42\\n>>> $`) });
    };
    const ended = async (from) => sim.waitFor({ timeoutMs: 5000, until: () => /boot_value seen/.test(sim.log.slice(from)) && sim._ex.cp_state() === 0 });
    const t2 = Date.now();
    sim.replLine(dropped); await wait(300);
    sim.softReboot();                               // Ctrl-D from the host
    await wait(100);
    const afterCtrlD = await answers('Ctrl-D');
    sim.replLine(dropped); await wait(300);
    let from = sim.log.length;
    sim._ex.cp_hard_reset();                        // the Reset button: boot.py, then code.py
    const reset = await ended(from);
    const afterReset = await answers('Reset');
    sim.replLine(dropped); await wait(300);
    from = sim.log.length;
    sim.runFile('/code.py');                        // Run, with the statement still asleep
    const ran = await ended(from);
    const afterRun = await answers('Run');
    await wait(Math.max(0, 2600 - (Date.now() - t2) % 2600) + 2600);   // past every dropped sleep's end
    const log = sim.readConsole({ all: true });
    check(afterCtrlD && reset && afterReset && ran && afterRun && !/the dropped statement went on|opcode|<function>/.test(log),
        `a REPL statement asleep at Ctrl-D, at Reset and at Run is dropped: the prompt answers at once (${afterCtrlD}, ${afterReset}, ${afterRun}) and the statement doesn't carry on (${!/the dropped statement went on|opcode|<function>/.test(log)})`);
}
// Ctrl-C and Reset end a paused sleep or input() at once, as on a board, where the sleep stops
// and input() raises KeyboardInterrupt (review finding R28: they waited for the sleep's time to
// be up, or for a line to be typed).  The exception is raised at the paused call.
{
    await sim.writeDriveFile('code.py', 'import time\nprint("sleeping")\ntry:\n    time.sleep(30)\nexcept KeyboardInterrupt:\n    print("interrupted at the sleep")\nname = input("Name? ")\nprint("not reached", name)\n');
    const within = async (pattern, from, ms = 1500) => { const t = Date.now(); return (await sim.waitFor({ timeoutMs: ms, from, pattern })) ? Date.now() - t : null; };
    let from = sim.log.length;
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 5000, from, pattern: /sleeping\n/ }); await wait(300);
    type('\x03');
    const atSleep = await within(/interrupted at the sleep\nName\? $/, from); await wait(300);
    type('\x03');
    const atInput = await within(/File "\/code.py", line 7, in <module>\nKeyboardInterrupt: \n[\s\S]*Code done/, from);
    from = sim.log.length;
    sim.replLine('import time; time.sleep(30)'); await wait(300);
    type('\x03');
    const atPrompt = await within(/KeyboardInterrupt: \n>>> $/, from);
    from = sim.log.length;
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 5000, from, pattern: /sleeping\n/ }); await wait(300);
    from = sim.log.length;
    sim._ex.cp_hard_reset();                        // Reset, in the 30 s sleep: the board starts again
    const afterReset = await within(/sleeping\n/, from, 3000);
    type('\x03'); await within(/Name\? $/, from); type('\x03');
    await sim.waitFor({ timeoutMs: 3000, until: () => sim._ex.cp_state() === 0 });
    from = sim.log.length;
    sim.replLine('import microcontroller; print(microcontroller.cpu.reset_reason)');
    const reason = (await within(/ResetReason\.\w+\n>>> $/, from)) !== null && sim.log.slice(from).match(/ResetReason\.(\w+)/)[1];
    check(reason === 'RESET_PIN', `after the Reset button, cpu.reset_reason is RESET_PIN (${reason}; review finding R32: it stayed POWER_ON)`);
    check(atSleep !== null && atInput !== null && atPrompt !== null && afterReset !== null,
        `Ctrl-C ends a 30 s sleep in code.py (${atSleep} ms, caught by the try around it), an input() (${atInput} ms) and a sleep at the prompt (${atPrompt} ms); Reset restarts a sleeping board (${afterReset} ms)`);
    sim.readConsole();
}
sim.close();

// What the host asks before a build's first frame (a page that starts its program as soon as the
// board is made, on a slow computer, gets there first): the VM is initialised before anything
// runs in it, whatever was asked (review finding R1: the heap didn't exist yet).
{
    const { bootBuild, serialDrain, startFile } = await import('../../js/node-host.mjs');
    const { HardwareBus } = await import('../../js/bus.mjs');
    const file = path.resolve(wasm || new URL('../../build-standard-sdk34/circuitpython.wasm', import.meta.url).pathname);
    const module = await WebAssembly.compile(await readFile(file));
    const early = async (ask, code = 'print("ran before the first frame")\n') => {
        const root = await mkdtemp(path.join(os.tmpdir(), 'early-'));
        await writeFile(path.join(root, 'code.py'), code);
        const { ex } = await bootBuild(module, { root, bus: new HardwareBus(), jspi: false });
        const drain = serialDrain(ex);
        let out = '';
        try {
            ask(ex);
            for (let i = 0; i < 60; i++) { ex.chassis_frame((performance.now() * 1000) | 0, 0); out += drain(); }
        } catch (e) { out += ` [${e}]`; }
        return out.replace(/\r/g, '');
    };
    const ran = await early((ex) => startFile(ex, '/code.py'));
    const prompt = await early((ex) => ex.cp_start_repl());
    check(/ran before the first frame\n/.test(ran) && />>> $/.test(prompt) && !/\[/.test(ran + prompt),
        `asked before the first frame: a program runs (${JSON.stringify(ran.trim().slice(-40))}), the REPL gives its prompt (${JSON.stringify(prompt.slice(-30))})`);
    // Two boards powered on: their random numbers differ (review finding R7: random was seeded from
    // /dev/random, which no host has, so with 0: the same numbers at every power-on).
    const dice = 'import random\nprint("random", random.getrandbits(30), random.getrandbits(30), random.randint(0, 10 ** 9))\n';
    const one = (await early((ex) => startFile(ex, '/code.py'), dice)).match(/random [\d ]+/)?.[0];
    const two = (await early((ex) => startFile(ex, '/code.py'), dice)).match(/random [\d ]+/)?.[0];
    check(one && two && one !== two, `random differs from one power-on to the next (${one} / ${two})`);
}
// The REPL starts with a fresh VM, as on a board, and so does a program after it (review finding
// R43).  The VM used to be kept when a program ended, so the prompt saw the program's globals; and
// a program started after the REPL had been used at power-on ran in the REPL's VM.
{
    const d2 = await mkdtemp(path.join(os.tmpdir(), 'repl-vm-'));
    await writeFile(path.join(d2, 'code.py'), 'secret = 42\nprint("program: repl_value seen", "repl_value" in globals())\n');
    const s2 = new Simulator({ board: 'generic', drive: d2, driveImage: d2 + '.img', ...(wasm ? { wasm } : {}) });
    await s2.start();
    const ask = async (line) => {
        const from = s2.log.length;
        s2.replLine(line);
        await s2.waitFor({ timeoutMs: 4000, pattern: /\n>>> $/, from });
        return s2.log.slice(from).replace(/\r/g, '').split('\n').slice(-2)[0].trim();     // the line before the new prompt: what it printed
    };
    // The REPL first, at power-on; then the program; then the REPL again.
    await ask('repl_value = 7');
    const kept = await ask('repl_value + 1');
    s2.softReboot();
    s2.runFile('/code.py');
    await s2.waitFor({ timeoutMs: 5000, until: () => /Code done/.test(s2.log) });
    const program = (s2.log.match(/program: repl_value seen (\w+)/) || [])[1];
    const secret = await ask('"secret" in globals()');
    const own = await ask('"repl_value" in globals()');
    check(kept === '8' && program === 'False' && secret === 'False' && own === 'False',
        `a fresh VM for the REPL and for a program after it: the REPL keeps its own variable from line to line (${kept}); the program sees the REPL's (${program}); the REPL after it sees the program's (${secret}) and its earlier own (${own})`);
    s2.close();
    await rm(d2, { recursive: true, force: true });
}
// A line longer than the serial input holds (4087 bytes), pasted into input() (review finding
// R48): the bytes past the first 4087 were dropped, the Enter with them, and input() waited for
// good.  Now the host keeps what doesn't fit and pushes it as the board takes what's there, and
// input() takes the line out of the serial input as it arrives.  Then a short line, as before.
{
    const d3 = await mkdtemp(path.join(os.tmpdir(), 'repl-long-'));
    await writeFile(path.join(d3, 'code.py'), 's = input("Long? ")\nprint("got", len(s), s[:3], s[-3:])\nt = input("Short? ")\nprint("then", t)\n');
    const s3 = new Simulator({ board: 'generic', drive: d3, driveImage: d3 + '.img', ...(wasm ? { wasm } : {}) });
    await s3.start();
    s3.runFile('/code.py');
    await s3.waitFor({ timeoutMs: 5000, until: () => /Long\? /.test(s3.log) });
    s3.sendLine('abc' + 'x'.repeat(9994) + 'xyz');
    await s3.waitFor({ timeoutMs: 10000, until: () => /Short\? /.test(s3.log) }).catch(() => {});
    s3.sendLine('ok');
    await s3.waitFor({ timeoutMs: 5000, until: () => /Code done/.test(s3.log) }).catch(() => {});
    const got = (s3.log.match(/got \d+ \S+ \S+/) || ['(no line)'])[0], then = (s3.log.match(/then \S+/) || ['(none)'])[0];
    check(got === 'got 10000 abc xyz' && then === 'then ok',
        `a 10,000-byte line pasted into input() arrives whole (${got}), and the next input() gets its own line (${then})`);
    s3.close();
    await rm(d3, { recursive: true, force: true });
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
