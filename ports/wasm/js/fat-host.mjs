// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/fat-host.mjs — the host's access to CIRCUITPY (a FAT drive), as a computer
// has it over USB: list, read, write and remove files on the drive itself, through the build's
// exports (port/fat_seed.c).  Call it between frames (the VM at a safe point).

import { fatVolumeBytes, readFatImage } from './fat-image.mjs';
const enc = new TextEncoder(), dec = new TextDecoder();

/** A drive image for a flash of `size` bytes, `saves` of them the saves partition's at its end (port/ram_flash.c's
 *  fat_saves_size), or null: one its size, or a shorter one of whole blocks (a drive from before the board had a saves
 *  partition: CIRCUITPY comes first in the image), the rest blank (the board formats a blank saves partition at
 *  power-on).  A shorter image that ends with a saves partition (its CIRCUITPY's FAT, by its boot sector, that much
 *  shorter than the image) keeps it: the saves moved to the end. */
export function fitDriveImage(bytes, size, saves = 0) {
    if (bytes.length === size) return bytes;
    if (bytes.length === 0 || bytes.length > size || bytes.length % 512) return null;
    const fitted = new Uint8Array(size);
    const fat = fatVolumeBytes(bytes);
    if (saves && fat && fat + saves === bytes.length) {
        fitted.set(bytes.subarray(0, fat));
        fitted.set(bytes.subarray(fat), size - saves);
    } else fitted.set(bytes);
    return fitted;
}

/** The larger drive for testing (the storage option 'large': the page's, the MCP server's): CIRCUITPY 32 MB, more than
 *  any of the boards' (not board-like), with the board's saves partition after it.  Before the first frame. */
export const LARGE_DRIVE_KB = 32 * 1024;
export function useLargeDrive(ex) {
    return Boolean(ex.cp_set_drive_kb?.(LARGE_DRIVE_KB + (ex.fat_saves_size?.() || 0) / 1024));
}

/** How a kept drive image goes onto a board's flash of `size` bytes (`saves` of them its saves partition's):
 *  { image }: loaded as it is (its CIRCUITPY the board's size, or not formatted yet: fitDriveImage);
 *  { files, dirs, saves, from }: its CIRCUITPY another size than the board's (a drive kept from before the board's
 *  drive was its real size, or with the larger drive for testing turned on or off): its directories and files
 *  (js/fat-image.mjs), for the host to copy onto the board's fresh drive, its saves partition's bytes (or null),
 *  and its CIRCUITPY's size; or null: not an image this board can use. */
export function placeDriveImage(bytes, size, saves = 0) {
    const fat = fatVolumeBytes(bytes), circuitpy = size - saves;
    if (!fat || fat === circuitpy) {
        const image = fitDriveImage(bytes, size, saves);
        return image ? { image } : null;
    }
    const drive = readFatImage(bytes);
    if (!drive) return null;
    const hasSaves = saves && fat + saves === bytes.length;
    return { ...drive, saves: hasSaves ? bytes.subarray(fat) : null, from: fat };
}

/** The line a host prints when it copied a kept drive's files onto the board's drive (placeDriveImage), with what
 *  didn't fit. */
export function driveCopiedNote(from, to, skipped) {
    const mb = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(n % 1048576 ? 1 : 0)} MB` : `${Math.round(n / 1024)} KB`;
    return `[sim] The drive kept for this board was ${mb(from)}; its drive is ${mb(to)} now, so its files were copied onto a fresh one`
        + (skipped.length ? `; these didn't fit: ${skipped.join(', ')}` : '') + '.\n';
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
        /** Make a directory: 0 (made, or there already), or a FatFs error. */
        mkdir(path) { return ex.cp_fat_mkdir ? withPath(path, (p) => ex.cp_fat_mkdir(p)) : -1; },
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
