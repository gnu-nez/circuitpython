// exFAT cards (MICROPY_FATFS_EXFAT, as CircuitPython's full builds have it), on the PyPortal: a card image made by
// mkfs.exfat (exfatprogs) is the card (/.sdcard.img, port/sim_card.c); the program mounts it with CircuitPython's
// own VfsFat, writes a file with a long name and reads it back; then fsck.exfat checks the image the board wrote.
//   node sim_tests/sdcard/test_exfat.mjs        (from ports/wasm, the PyPortal built; mkfs.exfat and fsck.exfat)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
// (By where it is: exfatprogs' -V prints its version but exits 1.)
const tool = (name) => ['/usr/sbin/' + name, '/sbin/' + name, '/usr/bin/' + name].find((p) => existsSync(p));
const mkfs = tool('mkfs.exfat'), fsck = tool('fsck.exfat');
if (!mkfs || !fsck) { console.log('== skipped: mkfs.exfat and fsck.exfat (exfatprogs) not found'); process.exit(0); }

const drive = await tempDir('exfat-');
const img = path.join(drive, '.sdcard.img');
await writeFile(img, Buffer.alloc(8 * 1024 * 1024));
execFileSync(mkfs, ['-L', 'EXFATCARD', img], { stdio: 'ignore' });
await writeFile(path.join(drive, 'code.py'), `import board, busio, storage, sdcardio, os
spi = busio.SPI(board.SCK, board.MOSI, board.MISO)
sd = sdcardio.SDCard(spi, board.SD_CS)
vfs = storage.VfsFat(sd)
storage.mount(vfs, "/sd")
print("label", vfs.label)
with open("/sd/a file with a rather long name.txt", "w") as f:
    f.write("written on an exFAT card")
with open("/sd/a file with a rather long name.txt") as f:
    print("read", f.read())
print("listed", os.listdir("/sd"))
print("blocks", sd.count())
storage.umount("/sd")
print("done")
`);
const sim = new Simulator({ board: 'adafruit_pyportal', drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 15000, until: () => /\ndone|Error|Traceback/.test(sim.readConsole({ all: true })) });
await sim.waitFor({ timeoutMs: 3000, minMs: 500, until: () => /Code done running/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(/label EXFATCARD/.test(out), "an exFAT card made by mkfs.exfat mounts with CircuitPython's own VfsFat (its label read)", out);
check(/read written on an exFAT card/.test(out) && /listed \['a file with a rather long name\.txt'\]/.test(out), 'a file with a long name written and read back, and listed', out);
check(/blocks 16384\b/.test(out), 'the card is the image\'s size: 16384 blocks (8 MB), not the folder card\'s 8192', out);
let fsckOut = '';
try { fsckOut = execFileSync(fsck, ['-n', img], { encoding: 'utf8' }); } catch (e) { fsckOut = `exit ${e.status}: ${e.stdout || ''}${e.stderr || ''}`; }
check(!/exit [1-9]/.test(fsckOut) && /clean|0 error|files/i.test(fsckOut), `fsck.exfat on the image the board wrote: clean (${fsckOut.trim().split('\n').pop()})`, fsckOut);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
