// The browser's WASI file system (js/wasi.js, WasiMemfs) refuses what WASI refuses, with WASI's
// error numbers (review finding R49): O_EXCL on what exists (EEXIST), O_DIRECTORY on a file and a
// path through a file (ENOTDIR), a folder that isn't there (ENOENT, and it isn't made), a seek
// before the start (EINVAL, the offset kept), mkdir over what exists (EEXIST), fd_close and
// fd_fdstat_get of a descriptor that isn't open (EBADF); a file opened to append is written at
// its end.  It accepted each (the folders made, the append written at 0, the seek reported as
// 18446744073709551611).  What worked still works: a file made in a folder that's there, read
// back; a folder made in one.  The imports are called as a build calls them, on a bare memory.
//   node sim_tests/wasi/test_memfs.mjs
import { WasiMemfs } from '../../js/wasi.js';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const E = { SUCCESS: 0, BADF: 8, EXIST: 20, INVAL: 28, NOENT: 44, NOTDIR: 54 };
const name = (n) => Object.keys(E).find((k) => E[k] === n) || String(n);
const O_CREAT = 1, O_DIRECTORY = 2, O_EXCL = 4, O_TRUNC = 8, APPEND = 1;

const fs = new WasiMemfs();
const memory = new WebAssembly.Memory({ initial: 1 });
fs.setInstance({ exports: { memory } });
const w = fs.getImports().wasi_snapshot_preview1;
const view = () => new DataView(memory.buffer);
const PATH = 1024, FD = 16, NW = 32, OFF = 40, IOV = 64, DATA = 2048;
const str = (s) => { const b = new TextEncoder().encode(s); new Uint8Array(memory.buffer, PATH, b.length).set(b); return b.length; };
const open = (path, oflags = 0, fdflags = 0) => { const n = str(path); const r = w.path_open(3, 0, PATH, n, oflags, 0n, 0n, fdflags, FD); return { r, fd: view().getUint32(FD, true) }; };
const mkdir = (path) => w.path_create_directory(3, PATH, str(path));
const write = (fd, text) => {
    const b = new TextEncoder().encode(text);
    new Uint8Array(memory.buffer, DATA, b.length).set(b);
    view().setUint32(IOV, DATA, true); view().setUint32(IOV + 4, b.length, true);
    return w.fd_write(fd, IOV, 1, NW);
};
const seek = (fd, offset, whence) => { const r = w.fd_seek(fd, BigInt(offset), whence, OFF); return { r, at: view().getBigUint64(OFF, true) }; };
const text = (path) => new TextDecoder().decode(fs.files.get(path) || new Uint8Array(0));

fs.writeFile('/dir/f.txt', 'abc');      // a folder with a file, as the host makes them

// What worked still works.
{
    const made = open('/dir/new.txt', O_CREAT | O_TRUNC);
    const wrote = made.r === E.SUCCESS ? write(made.fd, 'hello') : -1;
    const closed = w.fd_close(made.fd);
    const sub = mkdir('/dir/sub');
    const inSub = open('/dir/sub/x.txt', O_CREAT);
    check(made.r === E.SUCCESS && wrote === E.SUCCESS && closed === E.SUCCESS && text('/dir/new.txt') === 'hello' && sub === E.SUCCESS && fs.dirs.has('/dir/sub') && inSub.r === E.SUCCESS,
        `a file made in a folder that's there, written and read back (${JSON.stringify(text('/dir/new.txt'))}); a folder made in one, a file in it (${name(made.r)}, ${name(sub)}, ${name(inSub.r)})`);
}

// path_open.
{
    const excl = open('/dir/f.txt', O_CREAT | O_EXCL), exclDir = open('/dir', O_CREAT | O_EXCL), exclNew = open('/dir/excl.txt', O_CREAT | O_EXCL);
    check(excl.r === E.EXIST && exclDir.r === E.EXIST && exclNew.r === E.SUCCESS,
        `O_EXCL: on an existing file ${name(excl.r)}, on a folder ${name(exclDir.r)}, on a new name ${name(exclNew.r)} (EEXIST, EEXIST, SUCCESS)`);
    const asDir = open('/dir/f.txt', O_DIRECTORY), dirOk = open('/dir', O_DIRECTORY), noDir = open('/nothing', O_DIRECTORY);
    check(asDir.r === E.NOTDIR && dirOk.r === E.SUCCESS && noDir.r === E.NOENT,
        `O_DIRECTORY: on a file ${name(asDir.r)}, on a folder ${name(dirOk.r)}, on nothing ${name(noDir.r)} (ENOTDIR, SUCCESS, ENOENT)`);
    const through = open('/dir/f.txt/x', O_CREAT), throughRead = open('/dir/f.txt/x');
    check(through.r === E.NOTDIR && throughRead.r === E.NOTDIR && !fs.files.has('/dir/f.txt/x'),
        `a path through a file: made ${name(through.r)}, opened ${name(throughRead.r)} (ENOTDIR), nothing made`);
    const missing = open('/nodir/deeper/x.txt', O_CREAT);
    check(missing.r === E.NOENT && !fs.dirs.has('/nodir') && !fs.files.has('/nodir/deeper/x.txt'),
        `a file in a folder that isn't there: ${name(missing.r)} (ENOENT), and the folders aren't made`);
}

// Append, and seeking.
{
    const a = open('/dir/f.txt', 0, APPEND);
    const s0 = seek(a.fd, 0, 0);
    write(a.fd, 'de');
    check(a.r === E.SUCCESS && s0.r === E.SUCCESS && text('/dir/f.txt') === 'abcde', `a file opened to append is written at its end, even after a seek to 0: ${JSON.stringify(text('/dir/f.txt'))}`);
    const f = open('/dir/f.txt');
    seek(f.fd, 2, 0);
    const before = seek(f.fd, -5, 0), cur = seek(f.fd, -3, 1), back = seek(f.fd, 0, 1), end = seek(f.fd, -1, 2);
    check(before.r === E.INVAL && cur.r === E.INVAL && back.r === E.SUCCESS && back.at === 2n && end.r === E.SUCCESS && end.at === 4n,
        `a seek before the start: ${name(before.r)} (from the start), ${name(cur.r)} (from the offset), and the offset is kept (${back.at}); from the end, 1 back: ${end.at}`);
}

// path_create_directory.
{
    const overDir = mkdir('/dir'), overFile = mkdir('/dir/f.txt'), noParent = mkdir('/nodir/sub'), throughFile = mkdir('/dir/f.txt/sub');
    check(overDir === E.EXIST && overFile === E.EXIST && noParent === E.NOENT && throughFile === E.NOTDIR && fs.files.has('/dir/f.txt') && !fs.dirs.has('/dir/f.txt') && !fs.dirs.has('/nodir'),
        `mkdir over a folder ${name(overDir)}, over a file ${name(overFile)} (EEXIST, the file kept); in a folder that isn't there ${name(noParent)} (ENOENT); through a file ${name(throughFile)} (ENOTDIR)`);
}

// Descriptors that aren't open.
{
    const close = w.fd_close(77), stat = w.fd_fdstat_get(77, 256);
    const f = open('/dir/f.txt'), statOpen = w.fd_fdstat_get(f.fd, 256), closeOpen = w.fd_close(f.fd), closeAgain = w.fd_close(f.fd);
    const stdout = w.fd_fdstat_get(1, 256);
    check(close === E.BADF && stat === E.BADF && statOpen === E.SUCCESS && closeOpen === E.SUCCESS && closeAgain === E.BADF && stdout === E.SUCCESS,
        `a descriptor that isn't open: fd_close ${name(close)}, fd_fdstat_get ${name(stat)} (EBADF); an open one ${name(statOpen)}, closed ${name(closeOpen)}, closed again ${name(closeAgain)}; stdout ${name(stdout)}`);
}

console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exitCode = failed ? 1 : 0;
