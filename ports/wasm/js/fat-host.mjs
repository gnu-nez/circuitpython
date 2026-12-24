// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/fat-host.mjs — the host's access to CIRCUITPY (a FAT drive), as a computer
// has it over USB: list, read, write and remove files on the drive itself, through the build's
// exports (port/fat_seed.c).  Call it between frames (the VM at a safe point).

const enc = new TextEncoder(), dec = new TextDecoder();

/** A drive image for a flash of `size` bytes, `saves` of them the saves partition's at its end (port/ram_flash.c's
 *  fat_saves_size), or null: one its size, or a shorter one of whole blocks (a drive from a board with a smaller
 *  flash, or from before the board had a saves partition: CIRCUITPY comes first in the image), the rest blank (the
 *  board formats a blank saves partition at power-on).  A shorter image that ends with a saves partition (its
 *  CIRCUITPY's FAT, by its boot sector, that much shorter than the image: the Fruit Jam's before its flash was its
 *  real size) keeps it: the saves moved to the end. */
export function fitDriveImage(bytes, size, saves = 0) {
    if (bytes.length === size) return bytes;
    if (bytes.length === 0 || bytes.length > size || bytes.length % 512) return null;
    const fitted = new Uint8Array(size);
    const fat = fatBytes(bytes);
    if (saves && fat && fat + saves === bytes.length) {
        fitted.set(bytes.subarray(0, fat));
        fitted.set(bytes.subarray(fat), size - saves);
    } else fitted.set(bytes);
    return fitted;
}

/** The size of the FAT volume whose boot sector starts the bytes (CircuitPython's drives have no partition table), or 0. */
function fatBytes(b) {
    if (b.length < 512 || b[510] !== 0x55 || b[511] !== 0xaa) return 0;
    const perSector = b[11] | (b[12] << 8), sectors16 = b[19] | (b[20] << 8), sectors32 = (b[32] | (b[33] << 8) | (b[34] << 16) | (b[35] << 24)) >>> 0;
    return perSector * (sectors16 || sectors32);
}

/** null if the build has no FAT drive. */
export function fatHost(ex, memory) {
    if (!ex.cp_fat_list) return null;
    const mem = () => new Uint8Array(memory.buffer);
    const withBytes = (bytes, f) => {
        const p = ex.cp_host_alloc(bytes.length + 1);
        try { mem().set(bytes, p); mem()[p + bytes.length] = 0; return f(p); } finally { ex.cp_host_free(p); }
    };
    const withPath = (path, f) => withBytes(enc.encode(path), f);
    const result = () => mem().slice(ex.cp_fat_buf(), ex.cp_fat_buf() + ex.cp_fat_len());
    const api = {
        /** [{ name, dir, size }] or null (no such directory). */
        list(path = '/') {
            if (withPath(path, (p) => ex.cp_fat_list(p)) < 0) return null;
            return dec.decode(result()).split('\n').filter(Boolean).map((l) => {
                if (l.startsWith('d ')) return { name: l.slice(2), dir: true, size: 0 };
                const m = /^f (\d+) (.*)$/.exec(l);
                return { name: m[2], dir: false, size: Number(m[1]) };
            });
        },
        /** A file's bytes, or null. */
        read(path) { return withPath(path, (p) => ex.cp_fat_read(p)) < 0 ? null : result(); },
        readText(path) { const b = api.read(path); return b === null ? null : dec.decode(b); },
        /** Write a whole file (directories made): 0, or a FatFs error (7: denied, such as full). */
        write(path, data) {
            const bytes = typeof data === 'string' ? enc.encode(data) : data;
            return withPath(path, (pp) => withBytes(bytes, (pd) => ex.cp_fat_write(pp, pd, bytes.length)));
        },
        remove(path) { return withPath(path, (p) => ex.cp_fat_remove(p)); },
        /** Every file on the drive: [{ path, size }] (directories walked). */
        walk(dir = '/') {
            const out = [];
            for (const e of api.list(dir) || []) {
                const p = (dir === '/' ? '' : dir) + '/' + e.name;
                if (e.dir) out.push(...api.walk(p)); else out.push({ path: p, size: e.size });
            }
            return out;
        },
    };
    return api;
}
