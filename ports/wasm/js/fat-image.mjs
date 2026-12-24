// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/fat-image.mjs — the files on a FAT drive image (FAT12, FAT16 or FAT32, long names), read in the host, for a drive
// kept at another size than the board's now (an older image, or the larger drive for testing turned on or off): its
// files are copied onto the board's drive as files copied over USB would be (port/fat_seed.c, or the host's writes).

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** The FAT volume's size in bytes, by the boot sector at the image's start (CircuitPython's drives have no partition
 *  table), or 0 when it doesn't start with one. */
export function fatVolumeBytes(b) {
    if (!b || b.length < 512 || b[510] !== 0x55 || b[511] !== 0xaa) return 0;
    const perSector = u16(b, 11);
    if (![512, 1024, 2048, 4096].includes(perSector) || !b[13]) return 0;
    return perSector * (u16(b, 19) || u32(b, 32));
}

/** The drive's directories and files: { dirs: ['/lib', ...], files: [{ path: '/code.py', data: Uint8Array }, ...] },
 *  parents before their contents; or null when the image isn't a FAT drive. */
export function readFatImage(b) {
    const volume = fatVolumeBytes(b);
    if (!volume) return null;
    const bps = u16(b, 11), spc = b[13], reserved = u16(b, 14), nFats = b[16], rootEntries = u16(b, 17);
    const fatSectors = u16(b, 22) || u32(b, 36), totalSectors = u16(b, 19) || u32(b, 32);
    const rootSectors = Math.ceil(rootEntries * 32 / bps);
    const firstData = reserved + nFats * fatSectors + rootSectors;
    const clusters = Math.floor((totalSectors - firstData) / spc);
    const kind = clusters < 4085 ? 12 : clusters < 65525 ? 16 : 32;
    const fatAt = reserved * bps, clusterBytes = spc * bps;
    const next = (n) => {
        if (kind === 12) {
            const v = u16(b, fatAt + n + (n >> 1));
            return n & 1 ? v >> 4 : v & 0xfff;
        }
        return kind === 16 ? u16(b, fatAt + n * 2) : u32(b, fatAt + n * 4) & 0x0fffffff;
    };
    const end = kind === 12 ? 0xff8 : kind === 16 ? 0xfff8 : 0x0ffffff8;
    const chain = (first) => {
        const out = [];
        for (let n = first; n >= 2 && n < end && out.length <= clusters; n = next(n)) out.push(n);
        return out;
    };
    const clusterBytesOf = (n) => b.subarray((firstData + (n - 2) * spc) * bps, (firstData + (n - 1) * spc) * bps);
    const readChain = (first, size) => {
        const data = new Uint8Array(size);
        let at = 0;
        for (const n of chain(first)) {
            if (at >= size) break;
            const part = clusterBytesOf(n).subarray(0, Math.min(clusterBytes, size - at));
            data.set(part, at);
            at += part.length;
        }
        return data;
    };
    const entriesOf = (raw) => {
        const out = [];
        let long = [];
        for (let o = 0; o + 32 <= raw.length; o += 32) {
            const first = raw[o], attr = raw[o + 11];
            if (first === 0) break;
            if (first === 0xe5) { long = []; continue; }
            if (attr === 0x0f) {
                // A long name's part: 13 UTF-16 units, its place in the name in the low bits of the first byte.
                const seq = first & 0x1f, units = [];
                for (const [a, n] of [[1, 5], [14, 6], [28, 2]]) for (let i = 0; i < n; i++) units.push(u16(raw, o + a + 2 * i));
                long[seq - 1] = units;
                continue;
            }
            if (attr & 0x08) { long = []; continue; }          // the volume label
            let name;
            if (long.length) {
                const units = long.flat();
                const stop = units.indexOf(0);
                name = String.fromCharCode(...(stop < 0 ? units : units.slice(0, stop)).filter((u) => u !== 0xffff));
            } else {
                // An 8.3 name, its base and extension lower case where the entry says (FatFs: byte 12, 0x08 and 0x10).
                const dec = (from, to, lower) => {
                    const s = String.fromCharCode(...raw.subarray(o + from, o + to)).replace(/ +$/, '');
                    return lower ? s.toLowerCase() : s;
                };
                const base = dec(0, 8, raw[o + 12] & 0x08), ext = dec(8, 11, raw[o + 12] & 0x10);
                name = (first === 0x05 ? '\u00e5' + base.slice(1) : base) + (ext ? '.' + ext : '');
            }
            long = [];
            if (name === '.' || name === '..') continue;
            out.push({ name, dir: Boolean(attr & 0x10), first: (kind === 32 ? u16(raw, o + 20) << 16 : 0) | u16(raw, o + 26), size: u32(raw, o + 28) });
        }
        return out;
    };
    const dirs = [], files = [];
    const walk = (raw, at, depth) => {
        if (depth > 32) return;
        for (const e of entriesOf(raw)) {
            const p = `${at}/${e.name}`;
            if (e.dir) {
                dirs.push(p);
                const c = chain(e.first);
                const sub = new Uint8Array(c.length * clusterBytes);
                c.forEach((n, i) => sub.set(clusterBytesOf(n), i * clusterBytes));
                walk(sub, p, depth + 1);
            } else {
                files.push({ path: p, data: readChain(e.first, e.size) });
            }
        }
    };
    if (kind === 32) {
        const c = chain(u32(b, 44));
        const root = new Uint8Array(c.length * clusterBytes);
        c.forEach((n, i) => root.set(clusterBytesOf(n), i * clusterBytes));
        walk(root, '', 0);
    } else {
        const rootAt = (reserved + nFats * fatSectors) * bps;
        walk(b.subarray(rootAt, rootAt + rootSectors * bps), '', 0);
    }
    return { dirs, files };
}
