// The modules a full CircuitPython build has that the browser variant now builds (atexit, bitbangio, bitops,
// codeop, adafruit_bus_device, _pixelmap, tilepalettemapper, lvfontio, bitmapfilter, gifio, jpegio, qrio), on
// the simulated Pico 2 W.  First CircuitPython's own tests for them (tests/circuitpython, with their helpers
// from tests/testlib in the drive's /lib, where an imported module's __file__ has a folder): their output must
// be their .exp exactly.  (bitmapfilter_blend is left out: its .exp is the Unix port's, in double precision; a
// board, and this port, compute in single, and one line's rounding differs.)  Then the others, briefly.
//   node sim_tests/boards/raspberry_pi_pico2_w/test_modules.mjs     (from ports/wasm, after building the Pico 2 W)
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, cp, readFile, readdir } from 'node:fs/promises';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const here = path.dirname(new URL(import.meta.url).pathname), top = path.resolve(here, '../../../../..');
const T = path.join(top, 'tests/circuitpython'), LIB = path.join(top, 'tests/testlib');
const trim = (s) => s.replace(/\r/g, '').replace(/\n+$/, '');

const drive = await tempDir('pico2w-modules-');
await mkdir(path.join(drive, 'lib'));
for (const f of await readdir(LIB)) if (/\.(py|jpg)$/.test(f)) await cp(path.join(LIB, f), path.join(drive, 'lib', f));
const upstream = ['bitmapfilter_ironbow', 'bitmapfilter_lookup', 'bitmapfilter_mix', 'bitmapfilter_morph', 'bitmapfilter_solar', 'jpegio_decompress'];
for (const t of upstream) await cp(path.join(T, `${t}.py`), path.join(drive, `${t}.py`));
for (const f of ['qr_hello.raw']) await cp(path.join(here, 'assets', f), path.join(drive, f));
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'temp', type: 'mcp9808', i2c: { scl: 'GP5', sda: 'GP4' } }] } });
await sim.start();
for (const t of upstream) {
    sim.readConsole();                                   // (from here on)
    const before = sim.readConsole({ all: true }).length;
    sim.runFile(`/${t}.py`, { announceEnd: false });
    await sim.waitFor({ timeoutMs: 60000, minMs: 50, until: () => sim.state().phase !== 'code' });
    const out = trim(sim.readConsole({ all: true }).slice(before));
    const exp = trim(await readFile(path.join(T, `${t}.py.exp`), 'utf8'));
    check(out === exp, `CircuitPython's own ${t}: its output is its .exp exactly (${exp.split('\n').length} lines)`);
    if (out !== exp) {           // where it differs (an intermittent difference has to be caught with its evidence)
        const a = out.split('\n'), b = exp.split('\n');
        const i = a.findIndex((l, k) => l !== b[k]);
        console.log(`   first difference at line ${i + 1} of ${b.length} (got ${a.length}):\n     expected: ${JSON.stringify(b[i])}\n     got:      ${JSON.stringify(a[i])}`);
    }
}
await sim.writeDriveFile('t.py', [
    'import atexit, io, board, busio, digitalio, displayio, bitbangio, bitops, codeop, gifio, qrio, tilepalettemapper, lvfontio, _pixelmap, adafruit_pixelbuf',
    'from adafruit_bus_device.i2c_device import I2CDevice',
    'atexit.register(print, "atexit: ran at the end")',
    'print("codeop:", codeop.compile_command("x = 1") is not None, codeop.compile_command("if x:") is None)',
    'dst = bytearray(8); bitops.bit_transpose(bytes([0xFF, 0, 0, 0, 0, 0, 0, 0]), dst, width=8)',
    'print("bitops:", list(dst))',
    'dev = I2CDevice(busio.I2C(board.GP5, board.GP4), 0x18); b = bytearray(3); b[0] = 0x06',
    'with dev: dev.write_then_readinto(b, b, out_end=1, in_start=1)',
    'print("bus_device: manufacturer", hex((b[1] << 8) | b[2]))',
    'buf = io.BytesIO()',
    'with gifio.GifWriter(buf, 20, 20, displayio.Colorspace.RGB565, loop=False) as g:',
    '    bm = displayio.Bitmap(20, 20, 65535); bm.fill(0xF800); g.add_frame(bm, 0.1)',
    'print("gifio:", buf.getvalue()[:6], len(buf.getvalue()) > 400)',
    'qr = qrio.QRDecoder(99, 99)',
    'res = qr.decode(open("/qr_hello.raw", "rb").read(), qrio.PixelPolicy.EVERY_BYTE)',
    'print("qrio:", [r.payload for r in res])',
    'pal = displayio.Palette(2); pal[0] = 0x000000; pal[1] = 0xFFFFFF',
    'm = tilepalettemapper.TilePaletteMapper(pal, 2)',
    'tg = displayio.TileGrid(displayio.Bitmap(8, 4, 2), pixel_shader=m, width=2, height=1, tile_width=4, tile_height=4)',   // (its size in tiles comes from the TileGrid: indexing before divides by 0, candidate issue O)
    'm[0] = [1, 0]',
    'print("tilepalettemapper:", m[0])',
    'class Strip(adafruit_pixelbuf.PixelBuf):',
    '    def _transmit(self, buffer): pass',
    'strip = Strip(6, byteorder="RGB", auto_write=False)',
    'pm = _pixelmap.PixelMap(strip, (0, 2, 4)); pm.fill(0x110000)',
    'print("pixelmap:", strip[0], strip[1], strip[2])',
    'spi = bitbangio.SPI(board.GP10, MOSI=board.GP11, MISO=board.GP12); spi.try_lock(); spi.configure(baudrate=100000)',
    'try:',
    '    spi.write(b"ok"); print("bitbangio: written")',
    'except OSError as e:',
    '    print("bitbangio: write raised", e.errno)',      // (CircuitPython 10.3.2's, on a board too: candidate issue P)
    'spi.unlock(); spi.deinit()',
    'print("lvfontio:", hasattr(lvfontio, "OnDiskFont"))',
    'print("end of program")',
].join('\n'));
const before = sim.readConsole({ all: true }).length;
sim.runFile('/t.py');
await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => sim.state().phase !== 'code' });
const out = sim.readConsole({ all: true }).slice(before);
sim.close();
check(/codeop: True True/.test(out), 'codeop: a whole statement compiles, an unfinished one asks for more');
check(/bitops: \[1, 1, 1, 1, 1, 1, 1, 1\]/.test(out), 'bitops: a strand\'s byte spread over the eight outputs\' bits');
check(/bus_device: manufacturer 0x54/.test(out), 'adafruit_bus_device built in (no library on the drive): an I2CDevice reads the MCP9808\'s manufacturer id');
check(/gifio: b'GIF89a' True/.test(out), 'gifio: a 20x20 GIF written (above the size under which GifWriter overflows: candidate issue N)');
check(/qrio: \[b'hello simulator'\]/.test(out), 'qrio: the QR code decoded');
check(/tilepalettemapper: \(1, 0\)/.test(out), 'tilepalettemapper: a tile\'s colours mapped');
check(/pixelmap: \(17, 0, 0\) \(0, 0, 0\) \(17, 0, 0\)/.test(out), '_pixelmap: the mapped pixels set, the others not');
check(/bitbangio: write raised 5/.test(out) && /lvfontio: True/.test(out), 'bitbangio: an SPI made; its write raises EIO, as CircuitPython 10.3.2\'s does on a board (candidate issue P); lvfontio there');
check(/end of program[\s\S]*atexit: ran at the end/.test(out), 'atexit: the function registered runs after the program ends');
if (failed) console.log(out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
