// FeatherWings and sensors on the Feather RP2040 RFM, with Adafruit's drivers:
// the 3.5" TFT FeatherWing (adafruit_hx8357 under displayio, adafruit_tsc2007
// touch), the 4.2" SSD1683 e-ink (adafruit_ssd1683, black, white and red),
// and the Si7021, MAX17048, STCC4 and Mini I2C Gamepad.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/featherwings/test_featherwings.mjs
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';
import { attachI2CPart, attachWing } from '../../js/devices/sensors.mjs';
import { PINS } from '../../js/boards/adafruit_feather_rp2040_rfm.mjs';

const B = process.env.CPWASM_BUNDLE_LIB;
if (!B) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
// (adafruit_display_text and what it needs: the Feather's real firmware freezes none, D35)
const LIBS = ['adafruit_hx8357.py', 'adafruit_tsc2007.py', 'adafruit_ssd1683.py', 'adafruit_si7021', 'adafruit_max1704x.py', 'adafruit_stcc4.py', 'adafruit_seesaw', 'adafruit_register', 'adafruit_display_text', 'adafruit_bitmap_font', 'adafruit_ticks.py'];

// snap(parts): looked at once the program has printed "drawn", while it still runs (when a program
// ends, a display that redraws goes back to the terminal, as on a board).
async function run(code, attach, snap = null) {
    const drive = await tempDir('wing-');
    await mkdir(path.join(drive, 'lib'));
    for (const l of LIBS) await cp(path.join(B, l), path.join(drive, 'lib', l), { recursive: true });
    await writeFile(path.join(drive, 'code.py'), code.join('\n'));
    const sim = new Simulator({ board: 'adafruit_feather_rp2040_rfm', drive });
    await sim.start();
    const parts = attach(sim.bus);
    sim.runFile('/code.py');
    let seen = null;
    if (snap) {
        await sim.waitFor({ timeoutMs: 30000, until: () => /drawn/.test(sim.log) || sim.state().phase !== 'code' });
        seen = snap(parts);
    }
    await sim.waitFor({ timeoutMs: 30000, until: () => sim.state().phase !== 'code' });
    const out = sim.readConsole({ all: true });
    sim.close();
    return { out, parts, seen };
}

// The TFT FeatherWing: a red square and white text, and a touch.
const tft = await run(['import time, board, displayio, terminalio, adafruit_hx8357, adafruit_tsc2007',
    'from fourwire import FourWire', 'from adafruit_display_text import label', 'displayio.release_displays()',
    'bus = FourWire(board.SPI(), command=board.D10, chip_select=board.D9)',
    'display = adafruit_hx8357.HX8357(bus, width=480, height=320)',
    'g = displayio.Group()', 'p = displayio.Palette(1)', 'p[0] = 0xFF0000', 'g.append(displayio.TileGrid(displayio.Bitmap(40, 40, 1), pixel_shader=p, x=20, y=20))',
    'g.append(label.Label(terminalio.FONT, text="Wing", color=0xFFFFFF, x=200, y=160, scale=3))', 'display.root_group = g', 'display.refresh()', 'print("drawn")',
    'ts = adafruit_tsc2007.TSC2007(board.STEMMA_I2C())', 'time.sleep(0.5)', 'print("touched", ts.touched, ts.touch["x"] > 2000, ts.touch["y"] < 2000)'],
    (bus) => { const w = attachWing(bus, 'tft35', { cs: PINS.d9, dc: PINS.d10, clock: PINS.sck, scl: PINS.scl }); w.touch.touch(0.75, 0.25); return w; },
    ({ display: d }) => ({ red: d.rgb(30, 30).join(), white: (() => { let n = 0; for (let y = 140; y < 180; y++) for (let x = 190; x < 280; x++) if (d.rgb(x, y).every((v) => v > 200)) n++; return n; })() }));
check(tft.seen.red === '255,0,0' && tft.seen.white > 50, `the 3.5" TFT FeatherWing (adafruit_hx8357), while the program runs: red square ${tft.seen.red}, ${tft.seen.white} white text pixels`);
check(/touched True True True/.test(tft.out), `its TSC2007 (adafruit_tsc2007) reports the touch: ${(tft.out.match(/touched .*/) || [tft.out.slice(-200)])[0]}`);

// The 4.2" e-ink: black text and a red bar, after a refresh.
const ink = await run(['import time, board, displayio, terminalio, adafruit_ssd1683', 'from fourwire import FourWire',
    'from adafruit_display_text import label', 'displayio.release_displays()',
    'bus = FourWire(board.SPI(), command=board.D10, chip_select=board.D9, reset=None, baudrate=1000000)',
    'display = adafruit_ssd1683.SSD1683(bus, width=400, height=300, highlight_color=0xFF0000, busy_pin=None)',
    'g = displayio.Group()', 'bg = displayio.Palette(1)', 'bg[0] = 0xFFFFFF', 'g.append(displayio.TileGrid(displayio.Bitmap(400, 300, 1), pixel_shader=bg))',
    'r = displayio.Palette(1)', 'r[0] = 0xFF0000', 'g.append(displayio.TileGrid(displayio.Bitmap(100, 20, 1), pixel_shader=r, x=10, y=10))',
    'g.append(label.Label(terminalio.FONT, text="MeshFruit", color=0x000000, x=150, y=150, scale=3))',
    'display.root_group = g', 'time.sleep(display.time_to_refresh)', 'display.refresh()', 'print("refreshed")'],
    (bus) => attachWing(bus, 'eink42', { cs: PINS.d9, dc: PINS.d10, clock: PINS.sck }));
const e = ink.parts.display;
const black = (() => { let n = 0; for (let y = 130; y < 175; y++) for (let x = 140; x < 330; x++) if (e.rgb(x, y).join() === '0,0,0') n++; return n; })();
check(e.refreshCount >= 1 && e.rgb(50, 20).join() === '220,0,0' && e.rgb(5, 290).join() === '255,255,255' && black > 100,
    `the 4.2" SSD1683 e-ink (adafruit_ssd1683): refreshed ${e.refreshCount}×, red bar ${e.rgb(50, 20).join()}, white ${e.rgb(5, 290).join()}, ${black} black text pixels`);

// The sensors and the gamepad.
const s = await run(['import board, adafruit_si7021, adafruit_max1704x, adafruit_stcc4', 'from adafruit_seesaw.seesaw import Seesaw', 'i2c = board.STEMMA_I2C()',
    'si = adafruit_si7021.SI7021(i2c)', 'print("si7021", round(si.temperature, 1), round(si.relative_humidity))',
    'm = adafruit_max1704x.MAX17048(i2c)', 'print("max17048", round(m.cell_voltage, 2), round(m.cell_percent))',
    'c = adafruit_stcc4.STCC4(i2c)', 'print("stcc4", c.CO2)',
    'g = Seesaw(i2c, addr=0x50)', 'b = g.digital_read_bulk((1 << 6) | (1 << 5))', 'print("gamepad", bool(b & (1 << 6)), bool(b & (1 << 5)), g.analog_read(14))'],
    (bus) => { for (const p of ['si7021', 'max17048', 'stcc4']) attachI2CPart(bus, p, { scl: PINS.scl }); const g = attachI2CPart(bus, 'gamepad', { scl: PINS.scl }); g.press('X'); g.joystick(900, 512); return g; });
check(/si7021 22\.0 45/.test(s.out), `Si7021 (adafruit_si7021): ${(s.out.match(/si7021 .*/) || [s.out.slice(-300)])[0]}`);
check(/max17048 3\.9 76/.test(s.out), `MAX17048 (adafruit_max1704x): ${(s.out.match(/max17048 .*/) || ['?'])[0]}`);
check(/stcc4 600/.test(s.out), `STCC4 (adafruit_stcc4): ${(s.out.match(/stcc4 .*/) || ['?'])[0]}`);
check(/gamepad False True 900/.test(s.out), `Mini I2C Gamepad (adafruit_seesaw): X held, A not, joystick 900: ${(s.out.match(/gamepad .*/) || ['?'])[0]}`);
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
