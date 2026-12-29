// The status bar on a board's own screen, as CircuitPython 11.0.1 writes it (supervisor/shared/status_bar.c, updated
// when main.c updates it): as a program starts and ends and as the REPL starts and ends; its text the web workflow's
// Wi-Fi part ("Wi-Fi: off" without settings.toml), the file running, "Done" or "REPL", then the version, cut to fit
// with "..".  The Galactic Unicorn's 53 x 11 matrix leaves it six characters beside the logo, so it reads "Wi-F..", as
// the real board's did on 2026-12-27 (before the web workflow was simulated it read "Done.." and "REPL..").  The
// port's own status bar, which this replaced, left the bar empty.
// The lines around a program, as 11.0.1's main.c prints them: "code.py output:" before it, then "Code done running.",
// "Auto-reload is on. ..." (or off) and "Press any key ...", printed by the build, so they reach a board's own screen
// as on a board.  The hosts used to print the end lines themselves, to the console only, and none printed the first
// or the auto-reload line.  The real Galactic's matrix, 8 characters wide, showed the last of them wrapped, "eload.",
// its "l" between the logo and the bar; the PyPortal Titano's screen shows them whole.
// The rest of main.c's bar, read from the titles the console gets (the same update writes the screen's): a program that
// doesn't compile shows "2@code.py SyntaxError", its traceback naming "code.py" as main.c runs it (the port compiled
// it as "/code.py"); boot.py runs with the bar suspended, so "boot.py" never shows; the raw REPL (Ctrl-A) runs
// suspended after the friendly REPL's "Done", and Ctrl-B brings back "REPL"; safemode.py shows as any program does,
// with "safemode.py output:".  In safe mode main.c doesn't turn auto-reload on, and prints the reason after the
// auto-reload line, once the board waits.  The port showed boot.py and the raw REPL on the bar, "Done" after a
// syntax error, "Auto-reload is on." in safe mode, and the reason as the run started.
//   node sim_tests/supervisor/test_status_bar.mjs        (from ports/wasm; the Galactic Unicorn built; the Titano too, or
//                                                         its part is skipped)
import { Simulator, findBuild } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const END = '\nCode done running.\nAuto-reload is on. Simply save files over USB to run them or enter REPL to disable.\n'
    + '\nPress any key to enter the REPL. Use CTRL-D to reload.\n';

// A title's text without the snake, the Wi-Fi part and the version: "Done", "code.py", "2@code.py SyntaxError".
const WIFI = 'Wi-Fi: off ';
const text = (t) => t.replace(/^\u{1F40D}/u, '').replace(WIFI, '').replace(/ \S+$/, '');

let failed = 0;
const check = (ok, what, got = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got).slice(0, 700)); } };

const drive = tempDir('statusbar-');
writeFileSync(path.join(drive, 'code.py'), [
    'import board, displayio, framebufferio, supervisor, unicornmatrix',
    'displayio.release_displays()',
    'm = unicornmatrix.UnicornMatrix(53, 11, column_clock=board.COLUMN_CLOCK, column_data=board.COLUMN_DATA, row_bit_0=board.ROW_BIT_0)',
    'supervisor.runtime.display = framebufferio.FramebufferDisplay(m)',
    'print("kept")',
    '',
].join('\n'));

const sim = new Simulator({ board: 'pimoroni_galactic_unicorn', drive });
await sim.start();
const pause = (ms) => sim.waitFor({ timeoutMs: ms + 100, minMs: ms, until: () => false }).catch(() => {});

// The bar's six tiles (6 x 12 px, the last row cut off) start at x 17: the lit pixels in each.
const tiles = () => [0, 1, 2, 3, 4, 5].map((i) => {
    let n = 0;
    for (let x = 17 + 6 * i; x < 23 + 6 * i; x++) {
        for (let y = 0; y < 11; y++) if (Math.max(...sim.devices.matrix.rgb(x, y)) > 120) n++;
    }
    return n;
});

sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, minMs: 20, until: () => sim.state().phase !== 'code' });
await pause(500);
const done = tiles();
check(sim.log === `code.py output:\nkept\n${END}`, 'the console: "code.py output:", the program, then the end lines with "Auto-reload is on."', sim.log);
check(done.slice(0, 4).every((n) => n > 4) && done[4] === 2 && done[5] === 2,
    `after a program that keeps the matrix as its display, the bar reads four letters, then two dots (lit pixels per tile ${done.join(' ')})`, done);
check(sim.titles.length > 0 && sim.titles.every((t) => t.startsWith('\u{1F40D}' + WIFI)), `the bar starts with the web workflow's "Wi-Fi: off", as the board's firmware writes it`, sim.titles);

// At the prompt the bar's text, read from its tiles: "Wi-F..", the Wi-Fi part cut to fit, as on the real board.
const from = sim.log.length;
sim.replLine('import displayio, terminalio; t = {terminalio.FONT.get_glyph(c).tile_index: chr(c) for c in range(32, 127) if terminalio.FONT.get_glyph(c)}; b = displayio.CIRCUITPYTHON_TERMINAL[-1]; print("bar:", repr("".join(t.get(b[x, 0], "?") for x in range(b.width))))');
await sim.waitFor({ timeoutMs: 15000, minMs: 20, until: () => /bar: '/.test(sim.log.slice(from)) });
const repl = (sim.log.slice(from).match(/bar: '([^']*)'/) || [])[1];
check(repl === 'Wi-F..', `at the REPL the bar reads "${repl}" (the Wi-Fi part, cut to its two dots, as the real board's photo shows)`, sim.log.slice(from));

// The raw REPL: Ctrl-A ends the friendly REPL ("Done") and suspends the bar; a statement leaves it; Ctrl-B, "REPL".
{
    const n0 = sim.titles.length;
    const at = sim.log.length;
    sim.typeInput('\x01');
    await sim.waitFor({ timeoutMs: 10000, minMs: 20, until: () => /raw REPL; CTRL-B to exit\n>$/.test(sim.log.slice(at)) });
    const a = sim.titles.slice(n0).map(text);
    check(a.join() === 'Done', `Ctrl-A: the bar says "Done" as the friendly REPL ends (titles ${JSON.stringify(a)})`, a);
    const n1 = sim.titles.length;
    sim.typeInput('print(1)\x04');
    await sim.waitFor({ timeoutMs: 10000, minMs: 20, until: () => /OK1\n\x04\x04>$/.test(sim.log.slice(at)) });
    await pause(200);
    check(sim.titles.length === n1, 'a statement in the raw REPL: no update while the bar is suspended', sim.titles.slice(n1));
    const at2 = sim.log.length;
    sim.typeInput('\x02');
    await sim.waitFor({ timeoutMs: 10000, minMs: 20, until: () => />>> $/.test(sim.log.slice(at2)) });
    const b = sim.titles.slice(n1).map(text);
    check(b.join() === 'REPL', `Ctrl-B: back at the friendly prompt, "REPL" (titles ${JSON.stringify(b)})`, b);
}

sim.close();

// One drive's run on the Galactic: its console (all of it, across a reset) and the titles' text.
async function runOn(files, until) {
    const d = tempDir('statusbar-run-');
    for (const [n, c] of Object.entries(files)) writeFileSync(path.join(d, n), c);
    const s = new Simulator({ board: 'pimoroni_galactic_unicorn', drive: d });
    await s.start();
    s.runFile('/code.py');
    await s.waitFor({ timeoutMs: 30000, minMs: 20, until: () => until.test(s.readConsole({ all: true })) });
    await pause(300);
    const out = s.readConsole({ all: true });
    const titles = s.titles.map(text);
    s.close();
    return { out, titles };
}

// A program that doesn't compile.
{
    const { out, titles } = await runOn({ 'code.py': 'print("ok"\n' }, /Press any key/);
    check(out.startsWith('code.py output:\nTraceback (most recent call last):\n  File "code.py", line 2\nSyntaxError: invalid syntax\n'),
        'a program that doesn\'t compile: its traceback names "code.py"', out);
    check(titles.at(-2) === 'code.py' && titles.at(-1) === '2@code.py SyntaxError',
        `... and the bar shows "code.py", then "2@code.py SyntaxError" (titles ${JSON.stringify(titles)})`, titles);
}

// boot.py: its output on the console, never on the bar.
{
    const { out, titles } = await runOn({ 'boot.py': 'print("boot ran")\n', 'code.py': 'print("code ran")\n' }, /Press any key/);
    check(out.startsWith('boot.py output:\nboot ran\ncode.py output:\ncode ran\n'), 'boot.py, then code.py, each with its output line', out);
    check(!titles.some((t) => t.includes('boot.py')) && titles.includes('code.py'),
        `the bar never shows boot.py, then shows code.py (titles ${JSON.stringify(titles)})`, titles);
}

// Safe mode: safemode.py as a program, then the end lines with auto-reload off and the reason.
{
    const ask = 'import microcontroller\nmicrocontroller.on_next_reset(microcontroller.RunMode.SAFE_MODE)\nmicrocontroller.reset()\n';
    const { out, titles } = await runOn({ 'code.py': ask, 'safemode.py': 'import supervisor\nprint("reason", supervisor.runtime.safe_mode_reason)\n' },
        /safe mode because[\s\S]*Press any key/);
    const tail = 'safemode.py output:\nreason supervisor.SafeModeReason.PROGRAMMATIC\nAuto-reload is off.\n'
        + 'Running in safe mode! Not running saved code.\n\nYou are in safe mode because:\n'
        + 'The `microcontroller` module was used to boot into safe mode.\nPress reset to exit safe mode.\n'
        + '\nPress any key to enter the REPL. Use CTRL-D to reload.\n';
    check(out.endsWith(tail) && !out.includes('Code done running.'),
        'safe mode: "safemode.py output:", then "Auto-reload is off.", the reason, and the prompt, with no "Code done running."', out);
    check(titles.includes('safemode.py'), `safemode.py on the bar while it runs (titles ${JSON.stringify(titles)})`, titles);
}

// A program that turns auto-reload off: "Auto-reload is off." (supervisor.runtime.autoreload, as main.c reads it).
{
    const off = tempDir('statusbar-off-');
    writeFileSync(path.join(off, 'code.py'), 'import supervisor\nsupervisor.runtime.autoreload = False\nprint("off")\n');
    const s2 = new Simulator({ board: 'pimoroni_galactic_unicorn', drive: off });
    await s2.start();
    s2.runFile('/code.py');
    await s2.waitFor({ timeoutMs: 20000, minMs: 20, until: () => /Press any key/.test(s2.log) });
    check(s2.log === 'code.py output:\noff\n\nCode done running.\nAuto-reload is off.\n\nPress any key to enter the REPL. Use CTRL-D to reload.\n',
        'a program that turns auto-reload off: "Auto-reload is off."', s2.log);
    s2.close();
}

// The lines on a screen: the Titano's terminal (80 characters a row) at the prompt after a program.
if (await findBuild('adafruit_pyportal_titano')) {
    const t = tempDir('statusbar-titano-');
    writeFileSync(path.join(t, 'code.py'), 'print("hello")\n');
    const s3 = new Simulator({ board: 'adafruit_pyportal_titano', drive: t });
    await s3.start();
    s3.runFile('/code.py');
    await s3.waitFor({ timeoutMs: 20000, minMs: 20, until: () => /Press any key/.test(s3.log) });
    const from2 = s3.log.length;
    s3.replLine('import displayio, terminalio; t = {terminalio.FONT.get_glyph(c).tile_index: chr(c) for c in range(32, 127) if terminalio.FONT.get_glyph(c)}; s = displayio.CIRCUITPYTHON_TERMINAL[0]; r = ["".join(t.get(s[x, y], "?") for x in range(s.width)).rstrip() for y in range(s.height)]; print("ON SCREEN", [n for n in ("code.py output:", "hello", "Code done running.", "Auto-reload is on.", "Press any key to enter the REPL.") if any(n in line for line in r)])');
    await s3.waitFor({ timeoutMs: 15000, minMs: 20, until: () => /ON SCREEN \[/.test(s3.log.slice(from2)) });
    const seen = (s3.log.slice(from2).match(/ON SCREEN (\[.*\])/) || [])[1];
    check(seen === "['code.py output:', 'hello', 'Code done running.', 'Auto-reload is on.', 'Press any key to enter the REPL.']",
        `the Titano's screen shows the lines around the program: ${seen}`, s3.log.slice(from2));
    s3.close();
} else {
    console.log('SKIP the lines on a screen (the PyPortal Titano isn\'t built)');
}

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
