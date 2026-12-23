// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/fat-store.mjs — the board's drive (FAT, as on a board) kept in the browser's own storage,
// one image per board: IndexedDB, private to the page's site, in every browser (in a worker too).
// Clearing the site's data clears it.

const DB = 'cpwasm-drive-images', STORE = 'images';
let dbp = null;
const db = () => (dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
}));
const tx = async (mode, f) => {
    const d = await db();
    return new Promise((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const r = f(t.objectStore(STORE));
        t.oncomplete = () => resolve(r?.result);
        t.onerror = () => reject(t.error);
    });
};

/** The stored image for key (a Uint8Array), or null. */
export async function loadImage(key) {
    try { const v = await tx('readonly', (s) => s.get(key)); return v ? new Uint8Array(v) : null; } catch { return null; }
}
export async function saveImage(key, bytes) { await tx('readwrite', (s) => s.put(bytes, key)); }
export async function removeImage(key) { try { await tx('readwrite', (s) => s.delete(key)); } catch { /* none */ } }

/** Anything else the page keeps per board in the same storage (a file's handle, a copy waiting
 *  for the next start): structured-clone values. */
export async function loadKept(key) { try { return (await tx('readonly', (s) => s.get(key))) ?? null; } catch { return null; } }
export async function saveKept(key, value) { await tx('readwrite', (s) => s.put(value, key)); }
export const removeKept = removeImage;
