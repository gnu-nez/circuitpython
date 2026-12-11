// A PNG's pixels, for the page tests that look at a screenshot (what's on the screen, where reading a canvas back
// isn't possible: WebKit's for a canvas drawn by the worker read back black).  8-bit RGB or RGBA, not interlaced:
// what Playwright's screenshots are.
//   const img = decodePng(await locator.screenshot());   img.width, img.height, img.rgb(x, y) -> [r, g, b]
import { inflateSync } from 'node:zlib';

export function decodePng(buf) {
    let i = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
    const idat = [];
    while (i < buf.length) {
        const len = buf.readUInt32BE(i), kind = buf.toString('latin1', i + 4, i + 8), data = buf.subarray(i + 8, i + 8 + len);
        if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
        else if (kind === 'IDAT') idat.push(data);
        else if (kind === 'IEND') break;
        i += 12 + len;
    }
    if (depth !== 8 || (type !== 2 && type !== 6) || interlace) throw new Error(`a PNG this reader doesn't read (depth ${depth}, colour type ${type}, interlace ${interlace})`);
    const bpp = type === 6 ? 4 : 3, stride = width * bpp, raw = inflateSync(Buffer.concat(idat)), px = Buffer.alloc(height * stride);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        const out = px.subarray(y * stride, (y + 1) * stride), prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? out[x - bpp] : 0, b = prev ? prev[x] : 0, c = prev && x >= bpp ? prev[x - bpp] : 0;
            let v = line[x];
            if (filter === 1) v += a;
            else if (filter === 2) v += b;
            else if (filter === 3) v += (a + b) >> 1;
            else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
            out[x] = v & 255;
        }
    }
    return { width, height, rgb: (x, y) => [...px.subarray((y * width + x) * bpp, (y * width + x) * bpp + 3)] };
}
