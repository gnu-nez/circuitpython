// The Fruit Jam's storage: the saves partition (2 MB of flash after CIRCUITPY, FAT, CPSAVES, at /saves); the microSD
// card, which CircuitPython 11 mounts at /sd by itself when the slot's card-detect switch says one is in (its SPI
// pins then in use: the Fruit Jam library's Peripherals finds it so), unmounts when it comes out and mounts again when
// it goes back in, a program running; what a program writes back in the card's folder at the host; settings.toml's
// CIRCUITPY_SDCARD_USB = false leaving the pins alone, for sdioio.SDCard (the RP2's rules: four consecutive data
// pins, at most 50 MHz asked, the SD clock clk_sys / 4 at most, "SDIO Init Error 0x17" with no card) and for the
// Fruit Jam library's Peripherals, which then mounts the card with adafruit_sdcard over SPI.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/boards/adafruit_fruit_jam/test_storage.mjs   (from ports/wasm, the Fruit Jam built)
import path from 'node:path';
import { cpSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tempDir } from '../../tmpdir.mjs';
import { Simulator } from '../../../mcp/simulator.mjs';

const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

async function board({ card = true, settings = '', options = {} } = {}) {
    const drive = await tempDir('fruit-jam-storage-');
    for (const l of ['adafruit_tlv320.py', 'adafruit_bus_device', 'adafruit_sdcard.py', 'adafruit_simplemath.py', 'neopixel.py', 'adafruit_pixelbuf.py']) {
        cpSync(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
    }
    // The Fruit Jam library's Peripherals, on its own (the package's __init__ brings in its network and graphics too).
    cpSync(path.join(lib, 'adafruit_fruitjam', 'peripherals.py'), path.join(drive, 'lib', 'fj_peripherals.py'));
    if (settings) writeFileSync(path.join(drive, 'settings.toml'), settings);
    if (card) {
        mkdirSync(path.join(drive, '.sdcard', 'music'), { recursive: true });
        writeFileSync(path.join(drive, '.sdcard', 'hello.txt'), 'hello from the card\n');
        writeFileSync(path.join(drive, '.sdcard', 'music', 'tune.txt'), 'la la la\n');
    }
    const sim = new Simulator({ board: 'adafruit_fruit_jam', drive, boardOptions: { sdcard: card, ...options } });
    await sim.start();
    return { sim, drive };
}
async function run(sim, lines, { during = null } = {}) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    sim.readConsole();
    sim.runFile('/t.py');
    if (during) await during(sim);
    await sim.waitFor({ timeoutMs: 60000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}

// ── The saves partition ──
let { sim, drive } = await board();
let out = await run(sim, [
    'import os, storage',
    'm = storage.getmount("/saves")',
    'print("saves", m.label, m.readonly)',
    'with open("/saves/hiscore.txt", "w") as f: f.write("12345")',
    'print("read", open("/saves/hiscore.txt").read())',
    's = os.statvfs("/saves")',
    'print("size", s[0] * s[2])',
    'print("root", "saves" in os.listdir("/"), "sd" in os.listdir("/"))',
]);
check(/saves CPSAVES False/.test(out) && /read 12345/.test(out), 'the saves partition: mounted at /saves, labelled CPSAVES, writable by programs', out);
const size = Number(/size (\d+)/.exec(out)?.[1]);
check(size > 1900000 && size <= 2 * 1024 * 1024, 'its FAT fills its 2 MB (CIRCUITPY_SAVES_PARTITION_SIZE)', out);

// A drive from before the saves partition (an image of CIRCUITPY's 2 MB alone, as the page and MCP kept it): it loads,
// and the saves partition is made at power-on, as CircuitPython makes it with a fresh drive.
{
    await sim.writeDriveFile('keep.txt', 'kept');
    const images = await tempDir('fruit-jam-storage-images-');
    const whole = path.join(images, 'whole.img'), old = path.join(images, 'old.img');
    await sim.saveDriveImage(whole);
    const bytes = readFileSync(whole);
    writeFileSync(old, bytes.subarray(0, bytes.length - 2 * 1024 * 1024));
    const drive2 = await tempDir('fruit-jam-storage-old-');
    const sim2 = new Simulator({ board: 'adafruit_fruit_jam', drive: drive2, driveImage: old });
    await sim2.start();
    const o = await run(sim2, [
        'import os, storage',
        'print("old", open("/keep.txt").read(), storage.getmount("/saves").label, os.listdir("/saves"))',
        'with open("/saves/s.txt", "w") as f: f.write("saved")',
    ]);
    sim2.close();
    check(/old kept CPSAVES \[\]/.test(o) && bytes.length === 15 * 1024 * 1024 && readFileSync(old).length === bytes.length,
        `a drive image of CIRCUITPY alone, from before the saves: its files kept, the saves made (CPSAVES, empty) and written; saved back at the whole flash's ${bytes.length} bytes`, o);

    // A drive from before CIRCUITPY was the real board's 13 MB: a smaller CIRCUITPY (the Pico 2 W's 2556 KB drive, a file
    // on it) with the saves partition after it.  Its files are copied onto the board's 13 MB drive, a line saying so,
    // and its saves partition kept as it was (js/fat-host.mjs's placeDriveImage, by CIRCUITPY's boot sector).
    const pico = new Simulator({ board: 'raspberry_pi_pico2_w', drive: await tempDir('fruit-jam-storage-pico-') });
    await pico.start();
    await pico.writeDriveFile('from_small.txt', 'a smaller drive');
    const small = path.join(images, 'small.img');
    await pico.saveDriveImage(small);
    pico.close();
    const smallBytes = readFileSync(small), four = path.join(images, 'four.img');
    writeFileSync(four, Buffer.concat([smallBytes, bytes.subarray(bytes.length - 2 * 1024 * 1024)]));
    const sim3 = new Simulator({ board: 'adafruit_fruit_jam', drive: await tempDir('fruit-jam-storage-four-'), driveImage: four });
    await sim3.start();
    const note3 = sim3.readConsole({ all: true });
    const o3 = await run(sim3, [
        'import os',
        'print("four", open("/from_small.txt").read(), open("/saves/hiscore.txt").read(), os.statvfs("/")[0] * os.statvfs("/")[2] > 13000000)',
    ]);
    sim3.close();
    check(smallBytes.length === 2556 * 1024 && /four a smaller drive 12345 True/.test(o3) && /was 2\.5 MB; its drive is 13 MB now, so its files were copied/.test(note3)
        && readFileSync(four).length === 15 * 1024 * 1024,
        'a drive image from before (a 2.5 MB CIRCUITPY, then the saves): its files copied onto the board\'s 13 MB drive (a line says so), the saves kept; saved back at the whole flash', note3 + o3);
}

// ── The card at boot: mounted at /sd ──
out = await run(sim, [
    'import os, storage, board, digitalio',
    'print("sd", sorted(os.listdir("/sd")))',
    'print("music", os.listdir("/sd/music"))',
    'print("text", open("/sd/hello.txt").read().strip())',
    'm = storage.getmount("/sd")',
    'print("label", m.label, m.readonly)',
    'with open("/sd/from_board.txt", "w") as f: f.write("written by the Fruit Jam")',
    'try:',
    '    digitalio.DigitalInOut(board.SD_CS)',
    '    print("cs free")',
    'except ValueError as e:',
    '    print("cs", e)',
]);
check(/sd \['hello\.txt', 'music'\]/.test(out) && /music \['tune\.txt'\]/.test(out) && /text hello from the card/.test(out),
    'a card in the slot at boot: CircuitPython mounted it at /sd by itself (the card\'s own files, not CIRCUITPY\'s /sd)', out);
check(/label SDCARD False/.test(out), 'the card\'s own volume, writable by programs', out);
check(/cs .*in use/.test(out), 'the automount holds the card\'s pins: SD_CS in use', out);
check(readFileSync(path.join(drive, '.sdcard', 'from_board.txt'), 'utf8') === 'written by the Fruit Jam', 'what the program wrote is in the card\'s folder at the host once the program ends');

out = await run(sim, [
    'import fj_peripherals',
    'p = fj_peripherals.Peripherals()',
    'print("sd_check", p.sd_check())',
    'p.deinit()',
]);
check(/sd_check True/.test(out), 'the Fruit Jam library\'s Peripherals finds the card the core mounted (SD_CS in use, no placeholder.txt)', out);

// ── Taken out ──
sim.devices.sdSlot.set('out');
out = await run(sim, [
    'import os, board, digitalio, fj_peripherals',
    'print("sd", os.listdir("/sd"))',
    'cs = digitalio.DigitalInOut(board.SD_CS)',
    'print("cs free")',
    'cs.deinit()',
    'p = fj_peripherals.Peripherals()',
    'print("sd_check", p.sd_check())',
    'p.deinit()',
]);
check(/sd \['placeholder\.txt'\]/.test(out), 'taken out: /sd is CIRCUITPY\'s folder again (its placeholder.txt)', out);
check(/cs free/.test(out), 'its pins let go: SD_CS free', out);
check(/sd_check False/.test(out), 'Peripherals: no card (adafruit_sdcard over SPI finds none)', out);

// ── Put back in while a program runs ──
out = await run(sim, [
    'import os, time',
    'print("before", os.listdir("/sd"))',
    't0 = time.monotonic()',
    'while "hello.txt" not in os.listdir("/sd") and time.monotonic() - t0 < 5:',
    '    time.sleep(0.05)',
    'print("after", sorted(os.listdir("/sd")))',
], { during: async (s) => { await s.waitFor({ timeoutMs: 5000, pattern: /before/ }); s.devices.sdSlot.set('in'); } });
check(/before \['placeholder\.txt'\]/.test(out) && /after \['from_board\.txt', 'hello\.txt', 'music'\]/.test(out),
    'put back in, a program running: mounted again (as CircuitPython tries at each path it looks up), with what was written', out);

sim.devices.sdSlot.set('out');
await sim.waitFor({ timeoutMs: 300, minMs: 200 });
out = await run(sim, ['import os', 'print("sd", os.listdir("/sd"))']);
check(/sd \['placeholder\.txt'\]/.test(out), 'and out again: unmounted', out);

// ── sdioio, with CIRCUITPY_SDCARD_USB = false ──
({ sim, drive } = await board({ settings: 'CIRCUITPY_SDCARD_USB = false\n' }));
out = await run(sim, [
    'import os, board, sdioio, storage, microcontroller',
    'print("sd", os.listdir("/sd"))',
    'print("cpu", microcontroller.cpu.frequency)',
    'sd = sdioio.SDCard(clock=board.SDIO_CLOCK, command=board.SDIO_COMMAND, data=board.SDIO_DATA, frequency=25_000_000)',
    'print("sdio", sd.frequency, sd.width, sd.count())',
    'storage.mount(storage.VfsFat(sd), "/sd")',
    'print("files", sorted(os.listdir("/sd")))',
    'with open("/sd/sdio.txt", "w") as f: f.write("over SDIO")',
    'storage.umount("/sd")',
    'sd.deinit()',
    'sd = sdioio.SDCard(clock=board.SDIO_CLOCK, command=board.SDIO_COMMAND, data=board.SDIO_DATA, frequency=50_000_000)',
    'print("fastest", sd.frequency)',
    'sd.deinit()',
    'for kw in ({"data": [board.SDIO_DATA0]}, {"data": [board.SDIO_DATA0, board.SDIO_DATA1, board.SDIO_DATA3, board.SDIO_DATA2]}, {"frequency": 60_000_000}):',
    '    args = {"clock": board.SDIO_CLOCK, "command": board.SDIO_COMMAND, "data": board.SDIO_DATA, "frequency": 25_000_000}',
    '    args.update(kw)',
    '    try:',
    '        sdioio.SDCard(**args)',
    '    except ValueError as e:',
    '        print("refused", e)',
]);
check(/sd \['placeholder\.txt'\]/.test(out), 'CIRCUITPY_SDCARD_USB = false: no automount, the card\'s pins left alone', out);
check(/cpu 150000000/.test(out) && /sdio 25000000 4 8192/.test(out), 'sdioio.SDCard on SDIO_CLOCK, SDIO_COMMAND, SDIO_DATA: 25 MHz (150 MHz / 4 / 1.5), 4 bits wide, the card\'s 8192 blocks', out);
check(/files \['hello\.txt', 'music'\]/.test(out), 'mounted with storage.VfsFat: the card\'s files', out);
check(readFileSync(path.join(drive, '.sdcard', 'sdio.txt'), 'utf8') === 'over SDIO', 'written over SDIO: in the card\'s folder at the host once the program ends');
check(/fastest 37500000/.test(out), '50 MHz asked: 37.5 MHz, the PIO\'s fastest (clk_sys / 4)', out);
check(/refused Number of data_pins must be 4, not 1/.test(out) && /refused Data pins must be consecutive/.test(out) && /refused frequency must be <= 50000000/.test(out),
    'the RP2 driver\'s refusals: one data pin, data pins out of order, over 50 MHz', out);

// The Fruit Jam library's Peripherals, the pins left free: adafruit_sdcard over SD_SCK, SD_MOSI, SD_MISO and SD_CS
// (the slot in SD's SPI mode, js/devices/sd_spi.mjs), the same card.
out = await run(sim, [
    'import os, storage, fj_peripherals',
    'p = fj_peripherals.Peripherals()',
    'print("sd_check", p.sd_check())',
    'print("files", sorted(os.listdir("/sd")))',
    'with open("/sd/spi.txt", "w") as f: f.write("over SPI")',
    'storage.umount("/sd")',
    'p.deinit()',
]);
check(/sd_check True/.test(out) && /files \['hello\.txt', 'music', 'sdio\.txt'\]/.test(out),
    'CIRCUITPY_SDCARD_USB = false: Peripherals mounts the card itself with adafruit_sdcard over SPI (SD\'s SPI mode): the same card, what sdioio wrote on it', out);
check(readFileSync(path.join(drive, '.sdcard', 'spi.txt'), 'utf8') === 'over SPI', 'written over SPI: in the card\'s folder at the host once the program ends');

sim.devices.sdSlot.set('out');
out = await run(sim, [
    'import board, sdioio, digitalio',
    'try:',
    '    sdioio.SDCard(clock=board.SDIO_CLOCK, command=board.SDIO_COMMAND, data=board.SDIO_DATA, frequency=25_000_000)',
    'except OSError as e:',
    '    print("no card", e)',
    'cs = digitalio.DigitalInOut(board.SD_CS)',
    'print("pins free")',
]);
check(/no card SDIO Init Error 0x17/.test(out) && /pins free/.test(out), 'no card in the slot: "SDIO Init Error 0x17" (the card doesn\'t answer ACMD41), its pins let go', out);

// ── sdioio with the automount on: the pins are the card's ──
({ sim, drive } = await board());
out = await run(sim, [
    'import board, sdioio',
    'try:',
    '    sdioio.SDCard(clock=board.SDIO_CLOCK, command=board.SDIO_COMMAND, data=board.SDIO_DATA, frequency=25_000_000)',
    'except ValueError as e:',
    '    print("refused", e)',
]);
check(/refused .*in use/.test(out), 'with the card automounted, sdioio finds its pins in use (as on the board, without CIRCUITPY_SDCARD_USB = false)', out);

// ── No card at all ──
({ sim, drive } = await board({ card: false }));
out = await run(sim, ['import os', 'print("sd", os.listdir("/sd"))']);
check(/sd \['placeholder\.txt'\]/.test(out) && !existsSync(path.join(drive, '.sdcard')), 'no card: /sd is CIRCUITPY\'s', out);

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
