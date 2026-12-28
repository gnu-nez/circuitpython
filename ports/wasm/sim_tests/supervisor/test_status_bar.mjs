// The status bar on a board's own screen, as CircuitPython 11.0.1 writes it (supervisor/shared/status_bar.c, updated
// when main.c updates it): as a program starts and ends and as the REPL starts and ends; its text the file running,
// "Done" or "REPL", then the version, cut to fit with "..".  The Galactic Unicorn's 53 x 11 matrix leaves it six
// characters beside the logo, so a display a program keeps shows "Done.." once the program has ended.  The real board
// showed "Wi-F.." there on 2026-12-27: its Wi-Fi status comes first, from the web workflow, which isn't simulated.  The
// port's own status bar, which this replaced, left the bar empty.
//   node sim_tests/supervisor/test_status_bar.mjs        (from ports/wasm; the Galactic Unicorn built)
import { Simulator } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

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
check(done.slice(0, 4).every((n) => n > 4) && done[4] === 2 && done[5] === 2,
    `after a program that keeps the matrix as its display, the bar reads "Done..": four letters, then two dots (lit pixels per tile ${done.join(' ')})`, done);

// At the prompt the bar says "REPL" (main.c updates it as the REPL starts): read from its tiles.
const from = sim.log.length;
sim.replLine('import displayio, terminalio; t = {terminalio.FONT.get_glyph(c).tile_index: chr(c) for c in range(32, 127) if terminalio.FONT.get_glyph(c)}; b = displayio.CIRCUITPYTHON_TERMINAL[-1]; print("bar:", repr("".join(t.get(b[x, 0], "?") for x in range(b.width))))');
await sim.waitFor({ timeoutMs: 15000, minMs: 20, until: () => /bar: '/.test(sim.log.slice(from)) });
const repl = (sim.log.slice(from).match(/bar: '([^']*)'/) || [])[1];
check(repl === 'REPL..', `at the REPL the bar reads "${repl}" (REPL, then the version cut to its two dots)`, sim.log.slice(from));

sim.close();
console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
