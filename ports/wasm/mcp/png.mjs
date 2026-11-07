// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// mcp/png.mjs — a tiny RGB PNG encoder (Node's zlib), for display images.

import { deflateSync } from 'node:zlib';

const CRC = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, c]);
}

/** PNG bytes for width x height pixels from rgbAt(x, y) -> [r, g, b], scaled up. */
export function encodePng(width, height, rgbAt, scale = 1) {
    const W = width * scale, H = height * scale;
    const raw = Buffer.alloc((W * 3 + 1) * H);
    for (let y = 0; y < H; y++) {
        const row = y * (W * 3 + 1);
        for (let x = 0; x < W; x++) raw.set(rgbAt(Math.floor(x / scale), Math.floor(y / scale)), row + 1 + x * 3);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// The page's two looks for the e-paper's four levels (0 black .. 3 white).
export const PANEL_PALETTES = {
    exact: [[0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]],
    paper: [[38, 38, 40], [102, 102, 100], [163, 163, 158], [226, 226, 218]],
};
