// A baseline JPEG encoder, for the OV5640 model's JPEG output (the chip compresses on board): YCbCr with 4:2:2
// chroma (2x1, as the OV5640's), the standard quantisation tables (ITU-T T.81, Annex K) scaled by a quality, the
// standard Huffman tables, a separable DCT.  SOI, DQT, SOF0, DHT, SOS, the scan, EOI: what a baseline decoder
// (CircuitPython's jpegio) reads.
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
    28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const Q_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const Q_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];
// (Standard Huffman tables, T.81 K.3: code-length counts and values.)
const DC_L = { bits: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const DC_C = { bits: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const AC_L = { bits: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], vals: [0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa] };
const AC_C = { bits: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], vals: [0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa] };

function huffCodes({ bits, vals }) {
    const codes = new Map(); let code = 0, k = 0;
    for (let len = 1; len <= 16; len++) { for (let i = 0; i < bits[len - 1]; i++) codes.set(vals[k++], [code++, len]); code <<= 1; }
    return codes;
}
const COS = Array.from({ length: 8 }, (_, x) => Array.from({ length: 8 }, (_, u) => Math.cos(((2 * x + 1) * u * Math.PI) / 16)));
const K = (u) => (u ? 0.5 : 0.5 * Math.SQRT1_2);     // (T.81 A.3.3: C(0) = 1/sqrt 2, the 1/2 of each 1-D pass)
function fdct(block) {           // (8x8 samples, level-shifted, to coefficients: separable, orthonormal as T.81 A.3.3)
    const tmp = new Float64Array(64), out = new Float64Array(64);
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += block[y * 8 + x] * COS[x][u]; tmp[y * 8 + u] = s * K(u); }
    for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) { let s = 0; for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[y][v]; out[v * 8 + u] = s * K(v); }
    return out;
}

/** rgb: width x height x 3 bytes; quality 1-100.  A Uint8Array holding the JPEG. */
export function encodeJpeg(rgb, width, height, quality = 75) {
    const scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
    const qt = (t) => t.map((q) => Math.min(255, Math.max(1, Math.floor((q * scale + 50) / 100))));
    const qL = qt(Q_LUMA), qC = qt(Q_CHROMA);
    const out = []; const put = (...b) => out.push(...b), put16 = (v) => put(v >> 8, v & 255);
    put(0xff, 0xd8);
    for (const [id, q] of [[0, qL], [1, qC]]) { put(0xff, 0xdb); put16(67); put(id); for (let i = 0; i < 64; i++) put(q[ZIGZAG[i]]); }
    put(0xff, 0xc0); put16(17); put(8); put16(height); put16(width); put(3, 1, 0x21, 0, 2, 0x11, 1, 3, 0x11, 1);
    for (const [cls, t] of [[0x00, DC_L], [0x10, AC_L], [0x01, DC_C], [0x11, AC_C]]) { put(0xff, 0xc4); put16(19 + t.vals.length); put(cls, ...t.bits, ...t.vals); }
    put(0xff, 0xda); put16(12); put(3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0);
    const dcL = huffCodes(DC_L), acL = huffCodes(AC_L), dcC = huffCodes(DC_C), acC = huffCodes(AC_C);
    let acc = 0, nbits = 0;
    const bits = (code, len) => { acc = (acc << len) | code; nbits += len; while (nbits >= 8) { const b = (acc >> (nbits - 8)) & 255; out.push(b); if (b === 0xff) out.push(0); nbits -= 8; acc &= (1 << nbits) - 1; } };
    const cat = (v) => { let n = 0, a = Math.abs(v); while (a) { n++; a >>= 1; } return n; };
    const val = (v, n) => (v < 0 ? v + (1 << n) - 1 : v);
    const pred = [0, 0, 0];
    const block = (samples, comp, q, dc, ac) => {
        const c = fdct(samples), z = new Int32Array(64);
        for (let i = 0; i < 64; i++) z[i] = Math.round(c[ZIGZAG[i]] / q[ZIGZAG[i]]);
        const d = z[0] - pred[comp]; pred[comp] = z[0];
        const n = cat(d), [code, len] = dc.get(n); bits(code, len); if (n) bits(val(d, n), n);
        let run = 0;
        for (let i = 1; i < 64; i++) {
            if (z[i] === 0) { run++; continue; }
            while (run > 15) { const [c16, l16] = ac.get(0xf0); bits(c16, l16); run -= 16; }
            const m = cat(z[i]), [ac0, al] = ac.get((run << 4) | m); bits(ac0, al); bits(val(z[i], m), m); run = 0;
        }
        if (run) { const [e, el] = ac.get(0); bits(e, el); }
    };
    const px = (x, y) => { x = Math.min(width - 1, x); y = Math.min(height - 1, y); const i = (y * width + x) * 3; return [rgb[i], rgb[i + 1], rgb[i + 2]]; };
    const ycc = ([r, g, b]) => [0.299 * r + 0.587 * g + 0.114 * b, -0.168736 * r - 0.331264 * g + 0.5 * b + 128, 0.5 * r - 0.418688 * g - 0.081312 * b + 128];
    for (let my = 0; my < height; my += 8) for (let mx = 0; mx < width; mx += 16) {
        for (const bx of [0, 8]) {
            const s = new Float64Array(64);
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) s[y * 8 + x] = ycc(px(mx + bx + x, my + y))[0] - 128;
            block(s, 0, qL, dcL, acL);
        }
        for (const comp of [1, 2]) {
            const s = new Float64Array(64);
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const a = ycc(px(mx + 2 * x, my + y)), b = ycc(px(mx + 2 * x + 1, my + y)); s[y * 8 + x] = (a[comp] + b[comp]) / 2 - 128; }
            block(s, comp, qC, dcC, acC);
        }
    }
    if (nbits) bits((1 << (8 - nbits)) - 1, 8 - nbits);
    put(0xff, 0xd9);
    return Uint8Array.from(out);
}
