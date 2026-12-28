// The status bar on a board's own screen, as CircuitPython 11.0.1 writes it (supervisor/shared/status_bar.c, updated
// when main.c updates it): as a program starts and ends and as the REPL starts and ends; its text the file running,
// "Done" or "REPL", then the version, cut to fit with "..".  The Galactic Unicorn's 53 x 11 matrix leaves it six
// characters beside the logo, so a display a program keeps shows "Done.." once the program has ended.  The real board
// showed "Wi-F.." there on 2026-12-27: its Wi-Fi status comes first, from the web workflow, which isn't simulated.  The
// port's own status bar, which this replaced, left the bar empty.
// The lines around a program, as 11.0.1's main.c prints them: "code.py output:" before it, then "Code done running.",
// "Auto-reload is on. ..." (or off) and "Press any key ...", printed by the build, so they reach a board's own screen
// as on a board.  The hosts used to print the end lines themselves, to the console only, and none printed the first
// or the auto-reload line.  The real Galactic's matrix, 8 characters wide, showed the last of them wrapped, "eload.",
// its "l" between the logo and the bar; the PyPortal Titano's screen shows them whole.
//   node sim_tests/supervisor/test_status_bar.mjs        (from ports/wasm; the Galactic Unicorn built; the Titano too, or
//                                                         its part is skipped)
import { Simulator, findBuild } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const END = '\nCode done running.\nAuto-reload is on. Simply save files over USB to run them or enter REPL to disable.\n'
    + '\nPress any key to enter the REPL. Use CTRL-D to reload.\n';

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
    `after a program that keeps the matrix as its display, the bar reads "Done..": four letters, then two dots (lit pixels per tile ${done.join(' ')})`, done);

// At the prompt the bar says "REPL" (main.c updates it as the REPL starts): read from its tiles.
const from = sim.log.length;
sim.replLine('import displayio, terminalio; t = {terminalio.FONT.get_glyph(c).tile_index: chr(c) for c in range(32, 127) if terminalio.FONT.get_glyph(c)}; b = displayio.CIRCUITPYTHON_TERMINAL[-1]; print("bar:", repr("".join(t.get(b[x, 0], "?") for x in range(b.width))))');
await sim.waitFor({ timeoutMs: 15000, minMs: 20, until: () => /bar: '/.test(sim.log.slice(from)) });
const repl = (sim.log.slice(from).match(/bar: '([^']*)'/) || [])[1];
check(repl === 'REPL..', `at the REPL the bar reads "${repl}" (REPL, then the version cut to its two dots)`, sim.log.slice(from));

sim.close();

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
