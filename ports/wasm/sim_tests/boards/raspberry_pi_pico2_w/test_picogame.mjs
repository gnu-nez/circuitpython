// picogame (new in CircuitPython 11 on the RP2350) on the simulated Pico 2 W: a Scene on an ST7789 through
// busdisplay and FourWire on board.SPI(), with an 8x8 red Sprite; after a refresh the panel's memory has the square,
// and after the sprite moves and the scene refreshes again, the square is at its new place and its old place is
// background again (the Scene repaints what changed).
//   node sim_tests/boards/raspberry_pi_pico2_w/test_picogame.mjs     (from ports/wasm, after building the Pico 2 W)
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const drive = await tempDir('pico2w-picogame-');
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W, a TFT',
    base: 'raspberry_pi_pico2_w', parts: [{ id: 'tft', type: 'st7789', pins: { cs: 'GP17', dc: 'GP20' } }] } });
await sim.start();
await sim.writeDriveFile('t.py', [
    'import array, board, busdisplay, displayio, fourwire, picogame, time',
    'displayio.release_displays()',
    'bus = fourwire.FourWire(board.SPI(), command=board.GP20, chip_select=board.GP17, baudrate=24_000_000)',
    'display = busdisplay.BusDisplay(bus, b"\\x29\\x00", width=240, height=320, auto_refresh=False)',
    'size = display.width * picogame.STRIP_H * 2',
    'scene = picogame.Scene(display, bytearray(size), bytearray(size))',
    'red = picogame.rgb565(255, 0, 0)',
    'sprite = scene.add(picogame.Sprite(picogame.Bitmap(array.array("H", [red] * 64), 8, 8), x=20, y=30))',
    'scene.refresh()',
    'print("drawn", picogame.API_LEVEL > 0, picogame.FAST_DISPLAY_SUPPORTED, picogame.RGB444_SUPPORTED)',
    'time.sleep(0.3)',
    'sprite.x = 100',
    'scene.refresh()',
    'print("moved")',
    'time.sleep(0.3)',
].join('\n'));
const { tft } = sim.devices.custom;
let first = null;
sim.runFile('/t.py');
await sim.waitFor({ timeoutMs: 30000, minMs: 50, pattern: /drawn|Error/ });
const at = (x, y) => tft.tft.frame[y * tft.tft.width + x];
first = [at(20, 30), at(27, 37), at(28, 38)];
await sim.waitFor({ timeoutMs: 30000, minMs: 50, pattern: /moved|Error/ });
const second = [at(100, 30), at(107, 37), at(20, 30)];
await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => sim.state().phase !== 'code' });
const out = sim.readConsole({ all: true });
sim.close();
check(/drawn True True False/.test(out), `picogame on the Pico 2 W: API_LEVEL, FAST_DISPLAY_SUPPORTED True, RGB444_SUPPORTED False (${(out.match(/drawn.*/) || ['?'])[0]})`);
const hex = (a) => a.map((v) => `0x${(v ?? 0).toString(16)}`).join(' ');
check(first[0] === 0xF800 && first[1] === 0xF800 && first[2] !== 0xF800, `a Scene draws the 8x8 red sprite at (20, 30) on the ST7789: ${hex(first)}`);
check(second[0] === 0xF800 && second[1] === 0xF800 && second[2] !== 0xF800, `moved to (100, 30) and refreshed: there, and its old place background again: ${hex(second)}`);
if (failed) console.log(out.slice(-800));
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
