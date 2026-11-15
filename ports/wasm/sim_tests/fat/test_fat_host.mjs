// The host's access to a FAT CIRCUITPY (js/fat-host.mjs): the host writes a
// file the running board reads; the board's code (boot.py gave it the drive) writes one the host
// reads; the drive's listing, boot_out.txt among it.
//   node sim_tests/fat/test_fat_host.mjs [build-standard-sdk34/circuitpython.wasm]
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';
import { fatHost } from '../../js/fat-host.mjs';

const wasm = path.resolve(process.argv[2] || new URL('../../build-standard-sdk34/circuitpython.wasm', import.meta.url).pathname);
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
// The drive as an image file: what one board wrote is the next one's drive (the folder's copy off),
// through a power cycle too; exported to a folder.
{
    const img = path.join(await mkdtemp(path.join(os.tmpdir(), 'fat-img-')), 'CIRCUITPY-generic.img');
    const da = await mkdtemp(path.join(os.tmpdir(), 'fat-c-'));
    await writeFile(path.join(da, 'boot.py'), 'import storage\nstorage.remount("/", readonly=False)\n');
    await writeFile(path.join(da, 'code.py'), 'open("/notes.txt", "w").write("first")\nprint("noted")\n');
    const a = new Simulator({ board: 'generic', drive: da, wasmPath: wasm, driveImage: img });
    await a.start();
    a.runFile('/code.py');
    await waitFor(a, /noted|Error/);
    a.close();                                    // saves the image
    const { statSync } = await import('node:fs');
    const size = statSync(img).size;
    const db = await mkdtemp(path.join(os.tmpdir(), 'fat-d-'));
    await writeFile(path.join(db, 'code.py'), 'print("the folder B code.py")\n');
    const b = new Simulator({ board: 'generic', drive: db, wasmPath: wasm, driveImage: img });
    await b.start();
    const notes = b.fat.readText('/notes.txt'), code = b.fat.readText('/code.py');
    check(size === b._ex.fat_image_size() && notes === 'first' && /notes\.txt/.test(code),
        `the image (${size} bytes) is the next board's drive: /notes.txt "${notes}", and its code.py is the first board's (not the folder's)`);
    b.fat.write('/extra.txt', 'kept');
    await b.powerCycle();
    check(b.fat.readText('/extra.txt') === 'kept', 'a file the host wrote survives a power cycle (the image saved and loaded again)');
    const out = await mkdtemp(path.join(os.tmpdir(), 'fat-out-'));
    const files = await b.exportDrive(out);
    const { readFileSync, existsSync } = await import('node:fs');
    check(files.includes('/notes.txt') && readFileSync(path.join(out, 'notes.txt'), 'utf8') === 'first' && existsSync(path.join(out, 'boot_out.txt')) && !existsSync(path.join(out, '.fseventsd')),
        `exported to a folder: ${files.join(' ')} (not the drive's own markers)`);
    b.close();
}
// The host lists the drive while the program holds all the memory there is (the page's Drive card
// does, between two frames).  The listing mustn't need the VM's heap: an allocation that fails
// there, outside the VM, has no one to catch its MemoryError (review finding R1).
{
    const drive = await mkdtemp(path.join(os.tmpdir(), 'fat-full-'));
    await writeFile(path.join(drive, 'code.py'), [
        'import time', 'x = []',
        'for size in (1 << 20, 1 << 14, 256, 16):',
        '    try:', '        while True:', '            x.append(bytearray(size))',
        '    except MemoryError:', '        pass',
        'print("full")', 'time.sleep(5)', 'print("still running", len(x) > 0)', ''].join('\n'));
    const sim = new Simulator({ board: 'generic', drive, wasmPath: wasm });
    await sim.start();
    sim.pause(true);                        // frames one at a time, the host's calls between them
    const fat = fatHost(sim._ex, sim._ex.memory);
    sim.runFile('/code.py');
    let frames = 0, threw = null, names = [], text = null;
    while (!/full|Error/.test(sim.log) && frames++ < 500) await sim.step();
    try {
        names = (fat.list('/') || []).map((e) => e.name);
        text = fat.readText('/code.py');
        for (let i = 0; i < 3; i++) await sim.step();
    } catch (e) { threw = String(e); }
    check(/full/.test(sim.log) && threw === null && names.includes('code.py') && /still running/.test(text || ''),
        `with the heap full (the program holds it), the host lists the drive (${names.join(' ') || 'nothing'}) and reads a file${threw ? ': ' + threw : ''}`);
    sim.close();
}
// Before the board's first frame: the host's drive calls answer from the drive, not "no such
// file" (review finding R42: the drive is mounted when the VM starts, at the first frame, so a
// page that read code.py as soon as the board existed got nothing: its editor came up empty on
// a stored drive, and Save + Run would then have written that over the stored program).
{
    const { readFileSync } = await import('node:fs');
    const { bootBuild } = await import('../../js/node-host.mjs');
    const { HardwareBus } = await import('../../js/bus.mjs');
    const root = await mkdtemp(path.join(os.tmpdir(), 'fat-early-'));
    await writeFile(path.join(root, 'code.py'), 'print("on the drive")\n');
    const wasm = new URL('../../build-standard-sdk34/circuitpython.wasm', import.meta.url).pathname;
    const { ex } = await bootBuild(await WebAssembly.compile(readFileSync(wasm)), { root, bus: new HardwareBus(), jspi: false });
    const fat = fatHost(ex, ex.memory);
    const names = (fat.list('/') || []).map((f) => f.name), text = fat.readText('/code.py');
    const wrote = fat.write('/early.txt', 'written before the first frame');
    for (let i = 0; i < 3; i++) ex.chassis_frame((performance.now() * 1000) | 0, 0);
    check(names.includes('code.py') && text === 'print("on the drive")\n' && wrote === 0 && fat.readText('/early.txt') === 'written before the first frame',
        `before the board's first frame the host lists the drive (${names.join(' ') || 'nothing'}), reads code.py (${JSON.stringify(text)}) and writes a file (${wrote})`);
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
