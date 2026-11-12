// The host's access to a FAT CIRCUITPY (a WASM_FAT_DRIVE=1 build; js/fat-host.mjs): the host writes a
// file the running board reads; the board's code (boot.py gave it the drive) writes one the host
// reads; the drive's listing, boot_out.txt among it.
//   node sim_tests/fat/test_fat_host.mjs [build-standard-fat/circuitpython.wasm]
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';
import { fatHost } from '../../js/fat-host.mjs';

const wasm = path.resolve(process.argv[2] || new URL('../../build-standard-fat/circuitpython.wasm', import.meta.url).pathname);
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const waitFor = async (sim, re, ms = 10000) => { const t0 = Date.now(); while (!re.test(sim.log) && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 30)); };

// The host writes; the board reads.
{
    const drive = await mkdtemp(path.join(os.tmpdir(), 'fat-a-'));
    await writeFile(path.join(drive, 'code.py'), 'print("read:", open("/hello.txt").read())\n');
    const sim = new Simulator({ board: 'generic', drive, wasmPath: wasm });
    await sim.start();
    const fat = fatHost(sim._ex, sim._ex.memory);
    check(fat !== null, 'the build has a FAT drive the host can reach');
    const w = fat.write('/hello.txt', 'from the host');
    sim.runFile('/code.py');
    await waitFor(sim, /read:/);
    check(w === 0 && /read: from the host/.test(sim.log), `the host wrote /hello.txt (${w}); the running board read "${(sim.log.match(/read: (.*)/) || [])[1]}"`);
    sim.close();
}
// The board writes (boot.py gave its code the drive); the host reads.
{
    const drive = await mkdtemp(path.join(os.tmpdir(), 'fat-b-'));
    await writeFile(path.join(drive, 'boot.py'), 'import storage\nstorage.remount("/", readonly=False)\n');
    await writeFile(path.join(drive, 'code.py'), 'import os\nos.mkdir("/logs")\nwith open("/logs/out.txt", "w") as f:\n    f.write("from the board")\nprint("written")\n');
    const sim = new Simulator({ board: 'generic', drive, wasmPath: wasm });
    await sim.start();
    sim.runFile('/code.py');
    await waitFor(sim, /written|Error/);
    const fat = fatHost(sim._ex, sim._ex.memory);
    const files = fat.walk().map((f) => f.path).filter((p) => !p.includes('/.'));
    check(fat.readText('/logs/out.txt') === 'from the board' && files.includes('/boot_out.txt') && files.includes('/code.py'),
        `the board wrote /logs/out.txt; the host reads "${fat.readText('/logs/out.txt')}"; the drive: ${files.join(' ')}`);
    // MCP's simulator on a FAT build: its drive methods go through the drive itself.
    const viaSim = (await sim.readDrive('logs/out.txt')).toString();
    const names = await sim.listDrive('/');
    check(viaSim === 'from the board' && names.includes('logs/') && names.includes('boot_out.txt'), `MCP's simulator reads the board's file ("${viaSim}") and lists the drive (${names.filter((n) => !n.startsWith('.')).join(' ')})`);
    await sim.removeDrive('logs/out.txt');
    check(fat.read('/nope.txt') === null && fat.read('/logs/out.txt') === null, 'a missing file reads as null; the host removes a file');
    sim.close();
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
