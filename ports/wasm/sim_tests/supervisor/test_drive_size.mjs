// Each board's CIRCUITPY as large as the real board's (WASM_FAT_DRIVE_KB in its mpconfigboard.h, from its flash and
// CircuitPython's layout of it), the drive's FAT filling it; the larger drive for testing (storage 'large': 32 MB, not
// board-like), on which a file too large for the board's drive fits; a drive image kept at another size (the larger
// one, or one from before the board's drive was its real size) has its files copied onto the board's fresh drive,
// long names, folders and all, with a line saying so and naming what didn't fit; the saves partition kept as it was.
//   node sim_tests/supervisor/test_drive_size.mjs        (from ports/wasm; the boards built, those not built skipped)
import { Simulator, BOARDS, findBuild } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

let failed = 0;
const check = (ok, what, got = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got).slice(0, 700)); } };

// The real boards' CIRCUITPY, in KB: external flash less CircuitPython's 4 KB scratch sector; an RP2's flash less its
// firmware (1020 KB, or 1536 KB on the boards with a Pico W's Wi-Fi chip) and NVM (4 KB); the MagTag's FAT partition
// (partitions-4MB-no-ota.csv).
const REAL_KB = {
    'adafruit_magtag_2.9_grayscale': 960,
    circuitplayground_express: 2044,
    circuitplayground_bluefruit: 2044,
    adafruit_pyportal: 8188,
    adafruit_pyportal_titano: 8188,
    pimoroni_galactic_unicorn: 508,
    pimoroni_cosmic_unicorn: 508,
    pimoroni_stellar_unicorn: 508,
    raspberry_pi_pico2_w: 2556,
    raspberry_pi_pico2: 3072,
    adafruit_feather_rp2040_rfm: 7168,
    adafruit_fruit_jam: 13312,
};

async function run(sim, lines) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    return runFile(sim, '/t.py');
}
async function runFile(sim, file) {
    sim.readConsole();
    sim.runFile(file);
    await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}
// A drive folder with these files (copied onto the drive at power-on).
function folder(name, files) {
    const d = tempDir(name);
    for (const [f, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); writeFileSync(path.join(d, f), text); }
    return d;
}
const SIZE = ['import os', 's = os.statvfs("/")', 'print("size", s[0] * s[2], "free", s[0] * s[3])'];
const sizeOf = (out) => Number(/size (\d+)/.exec(out)?.[1]);
const CHECK = [...SIZE,
    'print("long", open("/A Long File Name.txt").read())',
    'import sys', 'sys.path.insert(0, "/lib")', 'import helper', 'print("lib", helper.WORD)',
    'print("big", "big.bin" in os.listdir("/"))', 'print("names", sorted(os.listdir("/")))'];

// ── Each board's drive ──
const sizes = [];
for (const [board, kb] of Object.entries(REAL_KB)) {
    if (!BOARDS[board] || !await findBuild(board)) { console.log(`   (${board}: not built, skipped)`); continue; }
    const sim = new Simulator({ board, drive: tempDir('drive-size-') });
    await sim.start();
    const ex = sim._ex, circuitpy = ex.fat_image_size() - (ex.fat_saves_size?.() || 0);
    const out = await run(sim, SIZE);
    sim.close();
    // (The FAT's own sectors and its whole clusters take a little of it.)
    sizes.push(`${board} ${circuitpy / 1024} KB, FAT ${sizeOf(out)}`);
    check(circuitpy === kb * 1024 && sizeOf(out) > kb * 1024 * 0.95 && sizeOf(out) <= kb * 1024,
        `${board}: CIRCUITPY ${kb} KB, as the real board's, its FAT filling it`, `${circuitpy} ${out}`);
}
console.log(`   (${sizes.join('; ')})`);

// ── The larger drive (MagTag): a 2 MB file doesn't fit its own drive, fits the larger one ──
// (boot.py gives the drive to programs, so they may write.)
const WRITING = {
    'boot.py': 'import storage\nstorage.remount("/", readonly=False)\n',
    'size.py': SIZE.join('\n'),
    'big.py': ['import os', 'try:', '    with open("/big.bin", "wb") as f:', '        for i in range(32):', '            f.write(bytes(65536))',
        '    print("wrote", os.stat("/big.bin")[6])', 'except OSError as e:', '    print("no room", e.errno)'].join('\n'),
};
async function started(sim) {
    await sim.start();
    sim.pressReset();
    await sim.waitFor({ timeoutMs: 10000, minMs: 300, until: () => sim.state().phase !== 'code' });
}
{
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive: folder('drive-size-mt-', WRITING) });
    await started(sim);
    const out = await runFile(sim, '/big.py');
    sim.close();
    check(/no room 28/.test(out), 'the MagTag\'s own drive: a 2 MB file doesn\'t fit (ENOSPC)', out);
}
const images = tempDir('drive-size-images-');
const largeImage = path.join(images, 'large.img');
{
    // Files to copy: a long name, a folder, a lower-case 8.3 name, and the 2 MB file (which the MagTag's drive hasn't room for).
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', storage: 'large', driveImage: largeImage, drive: folder('drive-size-large-', {
        ...WRITING, 'A Long File Name.txt': 'long name kept', 'lib/helper.py': 'WORD = "from lib"\n', 'check.py': CHECK.join('\n') }) });
    await started(sim);
    const size = sizeOf(await runFile(sim, '/size.py'));
    const out = await runFile(sim, '/big.py');
    sim.close();
    check(size > 32 * 1024 * 1024 * 0.98 && /wrote 2097152/.test(out),
        `the larger drive (storage 'large'): ${size} bytes of FAT, more than any board's, and the 2 MB file fits`, `${size} ${out}`);
    check(readFileSync(largeImage).length === 32 * 1024 * 1024, 'its image saved at its size, 32 MB', readFileSync(largeImage).length);
}

// ── A drive kept at another size: its files copied onto the board's drive ──
{
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive: tempDir('drive-size-copy-'), driveImage: largeImage });
    await sim.start();
    const note = sim.readConsole({ all: true });
    const out = await runFile(sim, '/check.py');
    sim.close();
    check(/\[sim\] The drive kept for this board was 32 MB; its drive is 960 KB now, so its files were copied onto a fresh one; these didn't fit: \/big\.bin\./.test(note),
        'a kept 32 MB image on the MagTag: a line says its files were copied onto the 960 KB drive, and names the one that didn\'t fit', note);
    check(sizeOf(out) > 960 * 1024 * 0.95 && sizeOf(out) <= 960 * 1024 && /long long name kept/.test(out) && /lib from lib/.test(out)
        && /big False/.test(out) && /'check\.py'/.test(out) && /'A Long File Name\.txt'/.test(out),
        'the MagTag\'s own drive again, with the files that fit: the long name, the folder, the lower-case name', out);
    check(readFileSync(largeImage).length === 960 * 1024, 'the image saved back at the board\'s drive size (960 KB)', readFileSync(largeImage).length);

    // And back to the larger drive: the 960 KB image's (FAT12) files onto it, all of them.
    const sim2 = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive: tempDir('drive-size-back-'), storage: 'large', driveImage: largeImage });
    await sim2.start();
    const note2 = sim2.readConsole({ all: true });
    const out2 = await runFile(sim2, '/check.py');
    sim2.close();
    check(/was 960 KB; its drive is 32 MB now, so its files were copied onto a fresh one\.\n/.test(note2) && sizeOf(out2) > 32 * 1024 * 1024 * 0.98
        && /long long name kept/.test(out2), 'and back on the larger drive: every file copied (no "didn\'t fit")', note2 + out2);
}

// ── An image that isn't a drive: refused, as before ──
{
    const junk = path.join(images, 'junk.img');
    writeFileSync(junk, Buffer.alloc(4096 * 3 + 100, 7));
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive: tempDir('drive-size-junk-'), driveImage: junk });
    let err = '';
    try { await sim.start(); } catch (e) { err = e.message; }
    sim.close?.();
    check(/no FAT drive/.test(err), 'an image of no FAT drive, not of whole blocks: refused', err);
}

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
