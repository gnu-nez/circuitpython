// An IBM System 34 MFM track (the PC's 1.44 MB format: 80 cylinders, 2 heads, 18 sectors of 512 bytes, 500 kbit/s at
// 300 RPM), encoded from the format itself, independently of CircuitPython's decoder (lib/adafruit_floppy), so that its
// mfm_readinto is checked against correct tracks rather than an encoder sharing its assumptions.  For the floppy drive
// model (js/devices/floppy_drive.mjs) and its tests.
//   Track: gap 4a (80 x 4E), sync (12 x 00), index mark (C2 C2 C2 with a missing clock, then FC), gap 1 (50 x 4E); per
//   sector: sync, ID address mark (A1 A1 A1 with a missing clock: 4489, then FE), C H R N, CRC; gap 2 (22 x 4E), sync,
//   data address mark (A1 x 3, FB), the 512 bytes, CRC; gap 3 (84 x 4E: the gap reads expect); gap 4b to the track's end.
//   CRC-16-CCITT (x^16 + x^12 + x^5 + 1, from FFFF) over the marks' A1s, the mark byte and the field.
//   MFM: a data bit's clock is 1 only between two 0s; a 1 cell is a flux transition.  At 500 kbit/s a cell is 1 us, so
//   transitions are 2, 3 or 4 us apart.

export const HD = { cylinders: 80, heads: 2, sectors: 18, size: 512, bitRate: 500000, rpm: 300 };

export function crc16(bytes, crc = 0xffff) {
    for (const b of bytes) {
        crc ^= b << 8;
        for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc;
}

// The track's bytes as cells: [{ byte, sync }], sync bytes carrying the missing clock.
function trackBytes(c, h, sectorData, { sectors = HD.sectors, size = HD.size, badCrc = new Set() } = {}) {
    const out = [];
    const put = (b, n = 1) => { for (let i = 0; i < n; i++) out.push({ byte: b, sync: false }); };
    const sync = (b) => out.push({ byte: b, sync: true });
    put(0x4e, 80); put(0x00, 12); sync(0xc2); sync(0xc2); sync(0xc2); put(0xfc); put(0x4e, 50);
    const n = Math.log2(size / 128);
    for (let r = 1; r <= sectors; r++) {
        put(0x00, 12); sync(0xa1); sync(0xa1); sync(0xa1);
        const id = [0xfe, c, h, r, n];
        put(id[0]); for (const b of id.slice(1)) put(b);
        const idCrc = crc16([0xa1, 0xa1, 0xa1, ...id]);
        put(idCrc >> 8); put(idCrc & 0xff);
        put(0x4e, 22); put(0x00, 12); sync(0xa1); sync(0xa1); sync(0xa1); put(0xfb);
        const data = sectorData(c, h, r);
        for (const b of data) put(b);
        let dCrc = crc16([0xa1, 0xa1, 0xa1, 0xfb, ...data]);
        if (badCrc.has(r)) dCrc ^= 0x0001;                  // (a damaged sector, for tests)
        put(dCrc >> 8); put(dCrc & 0xff);
        put(0x4e, 84);
    }
    const total = HD.bitRate * 60 / HD.rpm / 8;            // 12500 bytes a revolution
    while (out.length < total) put(0x4e);
    return out;
}

// The MFM cells of the track (an array of 0/1, two a data bit).  A sync A1 is 4489 (the clock between bits 4 and 5
// missing), a sync C2 is 5224 (between 3 and 4).
export function mfmCells(c, h, sectorData, opts) {
    const cells = [];
    let prev = 0;
    for (const { byte, sync } of trackBytes(c, h, sectorData, opts)) {
        if (sync) {
            const word = byte === 0xa1 ? 0x4489 : 0x5224;
            for (let i = 15; i >= 0; i--) cells.push((word >> i) & 1);
            prev = byte & 1;
            continue;
        }
        for (let i = 7; i >= 0; i--) {
            const d = (byte >> i) & 1;
            cells.push(prev === 0 && d === 0 ? 1 : 0, d);
            prev = d;
        }
    }
    return cells;
}

// The intervals between flux transitions, in seconds, from the index (a revolution).
export function fluxIntervals(c, h, sectorData, opts) {
    const cells = mfmCells(c, h, sectorData, opts), cell = 1 / (HD.bitRate * 2);
    const out = [];
    let since = 0;
    for (const v of cells) {
        since += cell;
        if (v) { out.push(since); since = 0; }
    }
    return out;
}
