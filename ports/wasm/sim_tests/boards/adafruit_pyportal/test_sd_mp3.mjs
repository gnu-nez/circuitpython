// The PyPortal's SD card and MP3 playback, as guides use them: no card
// (OSError "no SD card"), then a card (the drive's /.sdcard folder) mounted
// at /sd with storage.VfsFat, its files listed and read, a file written to
// it; and an MP3 from it played with audiomp3 and audioio for its length (decoded by CircuitPython's own decoder).
//   node sim_tests/boards/adafruit_pyportal/test_sd_mp3.mjs
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';
import { mp3 } from '../../survey/standins.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const code = [
    'import time, board, busio, storage, sdcardio, audioio, audiomp3',
    'spi = busio.SPI(board.SCK, board.MOSI, board.MISO)',
    'try:',
    '    sd = sdcardio.SDCard(spi, board.SD_CS)',
    'except OSError as e:',
    '    print("card:", e)',
    'else:',
    '    storage.mount(storage.VfsFat(sd), "/sd")',
    '    import os',
    '    print("files", sorted(os.listdir("/sd")))',
    '    print("text", open("/sd/hello.txt").read().strip())',
    '    with open("/sd/log.txt", "w") as f:',
    '        f.write("written on the card")',
    '    dec = audiomp3.MP3Decoder(open("/sd/sound.mp3", "rb"))',
    '    print("mp3", dec.sample_rate, dec.channel_count)',
    '    a = audioio.AudioOut(board.SPEAKER)',
    '    t = time.monotonic()',
    '    a.play(dec)',
    '    while a.playing:',
    '        time.sleep(0.01)',
    '    print("played", round(time.monotonic() - t, 1))',
].join('\n');

async function run(withCard) {
    const drive = await tempDir('ppsd-');
    await writeFile(path.join(drive, 'code.py'), code);
    await mkdir(path.join(drive, 'sd'));               // the mount point, as guides keep one
    if (withCard) {
        await mkdir(path.join(drive, '.sdcard'));
        await writeFile(path.join(drive, '.sdcard', 'hello.txt'), 'hello from the SD card\n');
        await writeFile(path.join(drive, '.sdcard', 'sound.mp3'), mp3());
    }
    const sim = new Simulator({ board: 'adafruit_pyportal', drive });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => sim.state().phase !== 'code' });
    const out = sim.readConsole({ all: true });
    const audio = sim.audio.status();
    sim.close();
    return { out, audio, drive };
}

const none = await run(false);
check(/card: no SD card/.test(none.out), 'no card: SDCard() raises OSError("no SD card")');
const card = await run(true);
check(/files \['hello.txt', 'sound.mp3'\]/.test(card.out) && /text hello from the SD card/.test(card.out), `a card mounted at /sd: ${(card.out.match(/files .*/) || ['?'])[0]}`);
const written = await readFile(path.join(card.drive, '.sdcard', 'log.txt'), 'utf8').catch(() => '');
check(written === 'written on the card', 'a file written to /sd lands on the card');
// (Decoded by CircuitPython's own MP3 decoder on the board, as on a PyPortal: the host is given PCM, a stream of
// about the MP3's length (its frames pad it a little), not the encoded file as with the Python stand-in.)
const heard = card.audio.last?.stream ? card.audio.last : null;     // (status(): the most recent of the history)
check(/mp3 44100 1/.test(card.out) && /played 0\.[56]/.test(card.out)   /* (a tenth long is load; short would be wrong) */ && heard && Math.abs(heard.seconds - 0.5) < 0.12,
    `an MP3 from the card: ${(card.out.match(/mp3 .*/) || ['?'])[0]}, ${(card.out.match(/played .*/) || ['?'])[0]} s, decoded on the board: the host given ${heard?.seconds} s of PCM`);
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
