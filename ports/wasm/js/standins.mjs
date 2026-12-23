// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/standins.mjs — stand-in files for assets a program uses but the drive doesn't
// have (images, sounds, fonts), so it runs unchanged and exercises more of itself:
// the guide survey's, the page's "make up missing files" option and MCP's `standins`.  Each stand-in is a valid file
// of its type, plainly a placeholder:
//   .bmp        an 8-bit indexed image (the board's display size, else 64x64): gray stripes;
//               24-bit when the code wants that (bits: 24)
//   .wav        0.5 s of a 440 Hz tone, 16-bit mono, 22050 Hz
//   .mp3        0.5 s of silence: 19 MPEG-1 Layer III frames, 128 kbit/s, 44.1 kHz, mono
//   .bdf .pcf   a bitmap font (BDF, or PCF: adafruit_bitmap_font goes by the name): a box per glyph, 6x10
// Whatever makes them says which files are made up.  It runs in Node and in a browser (no Buffer
// there: the few of its methods used here, on a Uint8Array).

export const STANDIN_TYPES = ['.bmp', '.wav', '.mp3', '.bdf', '.pcf'];

const B = globalThis.Buffer ?? (() => {
    class Buf extends Uint8Array {
        write(str, o = 0) { for (let i = 0; i < str.length; i++) this[o + i] = str.charCodeAt(i) & 255; return str.length; }
        _dv() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
        writeUInt32LE(v, o = 0) { this._dv().setUint32(o, v >>> 0, true); return o + 4; }
        writeInt32LE(v, o = 0) { this._dv().setInt32(o, v, true); return o + 4; }
        writeUInt16LE(v, o = 0) { this._dv().setUint16(o, v, true); return o + 2; }
        writeInt16LE(v, o = 0) { this._dv().setInt16(o, v, true); return o + 2; }
        writeUInt32BE(v, o = 0) { this._dv().setUint32(o, v >>> 0, false); return o + 4; }
        writeUInt16BE(v, o = 0) { this._dv().setUint16(o, v, false); return o + 2; }
        writeInt16BE(v, o = 0) { this._dv().setInt16(o, v, false); return o + 2; }
    }
    return {
        alloc: (n) => new Buf(n),
        from: (x) => { if (typeof x !== 'string') return Buf.from(x); const b = new Buf(x.length); b.write(x); return b; },
        concat: (list) => { const out = new Buf(list.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of list) { out.set(b, o); o += b.length; } return out; },
    };
})();

function bmp(width, height, bits = 8) {
    if (bits === 24) return bmp24(width, height);
    const rowBytes = (width + 3) & ~3, paletteSize = 256 * 4, offset = 14 + 40 + paletteSize;
    const size = offset + rowBytes * height;
    const b = B.alloc(size);
    b.write('BM', 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(offset, 10);
    b.writeUInt32LE(40, 14); b.writeInt32LE(width, 18); b.writeInt32LE(height, 22);
    b.writeUInt16LE(1, 26); b.writeUInt16LE(8, 28); b.writeUInt32LE(0, 30); b.writeUInt32LE(rowBytes * height, 34);
    b.writeUInt32LE(256, 46);
    for (let i = 0; i < 256; i++) { b[54 + i * 4] = i; b[55 + i * 4] = i; b[56 + i * 4] = i; }
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1;
            b[offset + y * rowBytes + x] = edge ? 0 : (((x + y) >> 3) & 1 ? 170 : 255);
        }
    }
    return b;
}

function bmp24(width, height) {
    const rowBytes = (width * 3 + 3) & ~3, offset = 54, size = offset + rowBytes * height;
    const b = B.alloc(size);
    b.write('BM', 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(offset, 10);
    b.writeUInt32LE(40, 14); b.writeInt32LE(width, 18); b.writeInt32LE(height, 22);
    b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(rowBytes * height, 34);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const v = x === 0 || y === 0 || x === width - 1 || y === height - 1 ? 0 : (((x + y) >> 3) & 1 ? 170 : 255);
        b.fill(v, offset + y * rowBytes + x * 3, offset + y * rowBytes + x * 3 + 3);
    }
    return b;
}

// Silent MP3 frames: a header (MPEG-1 Layer III, 128 kbit/s, 44.1 kHz, mono,
// no CRC) and zeros, which decoders play as silence; 417 bytes each.
export function mp3(frames = 19) {
    const frame = B.alloc(417);
    frame[0] = 0xFF; frame[1] = 0xFB; frame[2] = 0x90; frame[3] = 0xC4;
    return B.concat(Array.from({ length: frames }, () => frame));
}

function wav(seconds = 0.5, rate = 22050, hz = 440) {
    const n = Math.round(seconds * rate), b = B.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
    b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
    return b;
}

function bdf() {
    const lines = ['STARTFONT 2.1', 'FONT -standin-box-medium-r-normal--10-100-75-75-c-60-iso10646-1', 'SIZE 10 75 75',
        'FONTBOUNDINGBOX 6 10 0 -2', 'STARTPROPERTIES 2', 'FONT_ASCENT 8', 'FONT_DESCENT 2', 'ENDPROPERTIES', 'CHARS 95'];
    for (let c = 32; c < 127; c++) {
        lines.push(`STARTCHAR U+${c.toString(16).padStart(4, '0')}`, `ENCODING ${c}`, 'SWIDTH 600 0', 'DWIDTH 6 0', 'BBX 6 10 0 -2', 'BITMAP');
        for (let row = 0; row < 10; row++) lines.push(c === 32 ? '00' : row === 1 || row === 8 ? '78' : row > 1 && row < 8 ? '48' : '00');
        lines.push('ENDCHAR');
    }
    lines.push('ENDFONT');
    return B.from(lines.join('\n') + '\n');
}

// The same font as PCF, in the layout adafruit_bitmap_font's PCF reader
// expects: big-endian tables (accelerators with ink bounds, metrics, bitmaps
// padded to 4 bytes with the top bit first, BDF encodings) for ASCII 32-126.
function pcf() {
    const first = 32, last = 126, n = last - first + 1;
    const be = (fmt) => { const parts = []; return { u32: (v) => { const b = B.alloc(4); b.writeUInt32BE(v >>> 0); parts.push(b); },
        i16: (v) => { const b = B.alloc(2); b.writeInt16BE(v); parts.push(b); }, u16: (v) => { const b = B.alloc(2); b.writeUInt16BE(v); parts.push(b); },
        u8: (v) => parts.push(B.from([v])), raw: (b) => parts.push(b), done: () => { const f = B.alloc(4); f.writeUInt32LE(fmt); return B.concat([f, ...parts]); } }; };
    const metric = (t) => { t.i16(0); t.i16(6); t.i16(6); t.i16(8); t.i16(2); t.u16(0); };
    const accel = be(0x0C | 0x100);
    for (const v of [1, 1, 0, 1, 1, 0, 0, 0]) accel.u8(v);
    accel.u32(8); accel.u32(2); accel.u32(0);
    for (let i = 0; i < 4; i++) metric(accel);
    const metrics = be(0x0C); metrics.u32(n); for (let i = 0; i < n; i++) metric(metrics);
    const bitmaps = be(0x0E); bitmaps.u32(n);
    for (let i = 0; i < n; i++) bitmaps.u32(i * 40);
    for (const size of [n * 10, n * 20, n * 40, n * 80]) bitmaps.u32(size);
    for (let c = first; c <= last; c++) for (let row = 0; row < 10; row++) {
        const bits = c === 32 ? 0 : row === 1 || row === 8 ? 0x78 : row > 1 && row < 8 ? 0x48 : 0;
        bitmaps.raw(B.from([bits, 0, 0, 0]));
    }
    const enc = be(0x0C); enc.i16(first); enc.i16(last); enc.i16(0); enc.i16(0); enc.i16(first);
    for (let i = 0; i < n; i++) enc.u16(i);
    const tables = [[1 << 8, 0x0C | 0x100, accel.done()], [1 << 2, 0x0C, metrics.done()], [1 << 3, 0x0E, bitmaps.done()], [1 << 5, 0x0C, enc.done()]];
    const head = B.alloc(8 + 16 * tables.length);
    head.write('\x01fcp', 0, 'latin1'); head.writeUInt32LE(tables.length, 4);
    let offset = head.length;
    tables.forEach(([type, format, data], i) => {
        head.writeUInt32LE(type, 8 + 16 * i); head.writeUInt32LE(format, 12 + 16 * i);
        head.writeUInt32LE(data.length, 16 + 16 * i); head.writeUInt32LE(offset, 20 + 16 * i);
        offset += data.length;
    });
    return B.concat([head, ...tables.map((t) => t[2])]);
}

/** A stand-in for `file` (by its extension), or null for types we don't make. */
export function standIn(file, { width = 64, height = 64, bits = 8 } = {}) {
    const ext = file.toLowerCase().slice(file.lastIndexOf('.'));
    if (ext === '.bmp') return bmp(width, height, bits);
    if (ext === '.wav') return wav();
    if (ext === '.mp3') return mp3();
    if (ext === '.bdf') return bdf();
    if (ext === '.pcf') return pcf();
    return null;
}

/** File names with those types that a program's source mentions as string literals. */
export function assetsMentioned(source) {
    return [...new Set([...source.matchAll(/["']([^"'\n]+\.(?:bmp|wav|mp3|bdf|pcf))["']/gi)].map((m) => m[1]))];
}
