// A display a program keeps as supervisor.runtime.display, as CircuitPython 11 keeps it (CIRCUITPY_PERSIST_USER_DISPLAY:
// shared-module/displayio/lifetime.c): the 3.5" TFT FeatherWing on the Feather RP2040 RFM, made by one program
// (adafruit_hx8357 over fourwire) and chosen as supervisor.runtime.display.  When that program ends the display stays,
// showing the terminal; the next program finds it there, its bus's pins still in use, and draws on it; after
// displayio.release_displays() it's gone and its pins are free.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/featherwings/test_kept_display.mjs
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';
import { attachWing } from '../../js/devices/sensors.mjs';
import { PINS } from '../../js/boards/adafruit_feather_rp2040_rfm.mjs';

const B = process.env.CPWASM_BUNDLE_LIB;
if (!B) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
let failed = 0;
const check = (ok, what, out = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (out) console.log(out); } };

const drive = await tempDir('kept-display-');
await mkdir(path.join(drive, 'lib'));
await cp(path.join(B, 'adafruit_hx8357.py'), path.join(drive, 'lib', 'adafruit_hx8357.py'));
const square = (colour) => ['g = displayio.Group()', 'p = displayio.Palette(1)', `p[0] = ${colour}`,
    'g.append(displayio.TileGrid(displayio.Bitmap(40, 40, 1), pixel_shader=p, x=20, y=20))'];
await writeFile(path.join(drive, 'code.py'), ['import board, displayio, supervisor, adafruit_hx8357', 'from fourwire import FourWire',
    'displayio.release_displays()',
    'bus = FourWire(board.SPI(), command=board.D10, chip_select=board.D9)',
    'display = adafruit_hx8357.HX8357(bus, width=480, height=320)',
    ...square('0xFF0000'), 'display.root_group = g', 'display.refresh()',
    'supervisor.runtime.display = display', 'print("kept")'].join('\n'));
await writeFile(path.join(drive, 'second.py'), ['import time, board, digitalio, displayio, supervisor',
    'd = supervisor.runtime.display',
    'print("found:", type(d).__name__, d.width, d.height)',
    'try:', '    digitalio.DigitalInOut(board.D10).deinit()', '    print("D10 free")', 'except ValueError as e:', '    print("D10:", e)',
    ...square('0x00FF00'), 'd.root_group = g', 'd.refresh()', 'print("drawn")', 'time.sleep(0.3)'].join('\n'));
await writeFile(path.join(drive, 'third.py'), ['import board, digitalio, displayio, supervisor',
    'displayio.release_displays()',
    'print("after release:", supervisor.runtime.display)',
    'digitalio.DigitalInOut(board.D10).deinit()', 'print("D10 free")'].join('\n'));

const sim = new Simulator({ board: 'adafruit_feather_rp2040_rfm', drive });
await sim.start();
const wing = attachWing(sim.bus, 'tft35', { cs: PINS.d9, dc: PINS.d10, clock: PINS.sck, scl: PINS.scl });
const d = wing.display;
const ended = () => sim.waitFor({ timeoutMs: 30000, minMs: 20, until: () => sim.state().phase !== 'code' });

sim.runFile('/code.py');
await ended();
let out = sim.readConsole({ all: true });
check(/kept/.test(out) && !/Traceback/.test(out), 'the first program makes the display and keeps it as supervisor.runtime.display', out);
await sim.waitFor({ timeoutMs: 1500 });         // (the terminal is drawn by the display's next refreshes)
check(d.rgb(30, 30).join() !== '255,0,0', `when it ends the display shows the terminal, not its picture (${d.rgb(30, 30).join()} where the red square was)`);

let from = sim.log.length;
sim.runFile('/second.py');
await sim.waitFor({ timeoutMs: 30000, until: () => /drawn|Traceback/.test(sim.log.slice(from)) || sim.state().phase !== 'code' });
const green = d.rgb(30, 30).join();
await ended();
out = sim.log.slice(from);
check(/found: BusDisplay 480 320/.test(out), `the next program finds it as supervisor.runtime.display (${(out.match(/found: .*/) || ['-'])[0]})`, out);
check(/D10: D10 in use/.test(out), `its bus's pins are still in use (${(out.match(/D10.*/) || ['-'])[0]})`, out);
check(green === '0,255,0', `and it draws on it: a green square (${green})`, out);

from = sim.log.length;
sim.runFile('/third.py');
await ended();
out = sim.log.slice(from);
check(/after release: None/.test(out) && /D10 free/.test(out), 'after displayio.release_displays() it is gone and its pins are free', out);
sim.close();
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
