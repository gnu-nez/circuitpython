// The SD card slot in SD's SPI mode (js/devices/sd_spi.mjs), on the PyPortal: adafruit_sdcard (the pure-Python
// driver older guides use) over board.SPI() with SD_CS finds the card, its size from the CSD (the card's 8192
// blocks), reads and writes several blocks at once as one at a time, mounts it with storage.VfsFat, reads the files the host put in its folder (single and multiple block
// reads), writes one that takes several blocks (multiple block writes), which is in the card's folder at the host
// once the program ends; and with no card, says "no SD card".  The ESP32 on the same bus still answers.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/sdcard/test_sd_spi.mjs   (from ports/wasm, the PyPortal built)
import path from 'node:path';
import { cpSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tempDir } from '../tmpdir.mjs';
import { Simulator } from '../../mcp/simulator.mjs';

const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

async function run(card, code) {
    const drive = await tempDir('sd-spi-');
    for (const l of ['adafruit_sdcard.py', 'adafruit_bus_device']) cpSync(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
    if (card) {
        mkdirSync(path.join(drive, '.sdcard', 'music'), { recursive: true });
        writeFileSync(path.join(drive, '.sdcard', 'hello.txt'), 'hello from the card\n');
        writeFileSync(path.join(drive, '.sdcard', 'music', 'long.txt'), 'la '.repeat(1000));
    }
    writeFileSync(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'adafruit_pyportal', drive });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 90000, until: () => /\ndone|Traceback/.test(sim.readConsole({ all: true })) });
    await sim.waitFor({ timeoutMs: 10000, until: () => sim.state().phase !== 'code' });
    const out = sim.readConsole({ all: true });
    sim.close();
    return { out, drive };
}

const code = `import board, busio, digitalio, storage, os
import adafruit_sdcard
spi = board.SPI()
cs = digitalio.DigitalInOut(board.SD_CS)
try:
    sd = adafruit_sdcard.SDCard(spi, cs)
except OSError as e:
    print("error", e)
else:
    print("blocks", sd.count())
    a, b, ab = bytearray(512), bytearray(512), bytearray(1024)
    sd.readblocks(0, a)
    sd.readblocks(1, b)
    sd.readblocks(0, ab)
    print("multiread", ab == a + b, a[510:512] == b"\\x55\\xaa")
    w = bytearray(range(256)) * 4
    sd.writeblocks(8190, w)
    r = bytearray(1024)
    sd.readblocks(8190, r)
    print("multiwrite", r == w)
    storage.mount(storage.VfsFat(sd), "/sd")
    print("files", sorted(os.listdir("/sd")))
    print("hello", repr(open("/sd/hello.txt").read()))
    print("long", len(open("/sd/music/long.txt").read()))
    with open("/sd/written.txt", "w") as f:
        f.write("0123456789" * 300)
    print("back", len(open("/sd/written.txt").read()))
    storage.umount("/sd")
print("done")
`;

{
    const { out, drive } = await run(true, code);
    check(/blocks 8192/.test(out), 'adafruit_sdcard over board.SPI() with SD_CS: the card answers, its size from its CSD (8192 blocks)', out);
    check(/multiread True True/.test(out), 'two blocks read at once (CMD18 to CMD12) are the two read one at a time (CMD17), block 0 the FAT boot sector', out);
    check(/multiwrite True/.test(out), 'two blocks written at once (CMD25, its stop token) read back', out);
    check(/files \['hello\.txt', 'music'\]/.test(out), 'mounted with storage.VfsFat: the files the host put in the card\'s folder', out);
    check(/hello 'hello from the card\\n'/.test(out) && /long 3000/.test(out), 'their contents read (one block, and several: 3000 bytes)', out);
    check(/back 3000/.test(out), 'a file written over SPI (3000 bytes, several blocks) reads back', out);
    const written = path.join(drive, '.sdcard', 'written.txt');
    check(existsSync(written) && readFileSync(written, 'utf8') === '0123456789'.repeat(300), 'and is in the card\'s folder at the host once the program ends');
}
{
    const { out } = await run(false, code);
    check(/error no SD card/.test(out), 'no card in the slot: adafruit_sdcard says "no SD card"', out);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
