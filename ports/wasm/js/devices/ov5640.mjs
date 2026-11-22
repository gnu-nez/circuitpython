// The OV5640 camera (Stage B, part 1), as CircuitPython's adafruit_ov5640 drives it: an I2C target (SCCB) at 0x3C with
// 16-bit register addresses, its chip ID (0x300A/0x300B: 0x56 0x40), every register the driver writes kept, and its
// output derived from them as the chip's: the path (0x501F: 0x00 YUV422, 0x01 RGB, 0x03 RAW), the format (0x4300: 0x30
// YUYV, 0x10 Y8, 0x00 RAW, 0x61 RGB565, big-endian: {r,g[5:3]} then {g[2:0],b}), JPEG (the YUV path with 0x3821 bit 5), the
// size (0x3808-0x380B).  The picture: a moving test pattern (colour bars, a white square crossing them).
import { encodeJpeg } from './jpeg_encoder.mjs';

export const OV5640_ADDRESS = 0x3c;

export class OV5640 {
    constructor({ address = OV5640_ADDRESS } = {}) {
        this.address = address;
        // The chip ID, and the power-on defaults the driver relies on without writing them: 0x4407 (COMPRESSION CTRL07, the
        // JPEG quantisation scale), 0x04 per the OV5640 datasheet as recalled (not checked against the document: FUTURE-WORK).
        this.regs = new Map([[0x300a, 0x56], [0x300b, 0x40], [0x4407, 0x04]]);
        this._addr = 0;
        this.captures = 0;
    }
    reg(a) { return this.regs.get(a) ?? 0; }
    // The camera's own microcontroller, as its autofocus firmware behaves: held in reset (0x3000 bit 5) while the firmware is
    // loaded (0x8000 on), started (0x3000 cleared) it reports idle (0x3029: 0x70, what the driver waits for); a command
    // (0x3022) is acknowledged (0x3023: 0), a focus trigger (0x03) ends focused (0x10), a release (0x08) idle.
    _write(a, v) {
        this.regs.set(a, v);
        if (a >= 0x8000) this._firmware = true;
        else if (a === 0x3000) {
            if (v & 0x20) this._mcuReset = true;
            else if (this._mcuReset && this._firmware) { this._mcuReset = false; this.regs.set(0x3029, 0x70); }
        } else if (a === 0x3022 && this._firmware && !this._mcuReset && v !== 0) {
            this.regs.set(0x3023, 0);
            if (v === 0x03) this.regs.set(0x3029, 0x10);
            else if (v === 0x08) this.regs.set(0x3029, 0x70);
        }
    }
    i2cTransfer(out, inLen) {
        if (out.length >= 2) {
            this._addr = (out[0] << 8) | out[1];
            for (let i = 2; i < out.length; i++) this._write(this._addr + i - 2, out[i]);
        }
        if (!inLen) return undefined;
        const r = new Uint8Array(inLen);
        for (let i = 0; i < inLen; i++) r[i] = this.reg(this._addr + i);
        return r;
    }
    /** What the registers ask for: { kind: 'rgb565' | 'yuyv' | 'y8' | 'raw' | 'jpeg', width, height }. */
    output() {
        // (espcamera: the esp32-camera driver's settings, which set the sensor up itself on a board.)
        if (this.espConfig) return { kind: this.espConfig.kind, width: this.espConfig.width, height: this.espConfig.height };
        const width = (this.reg(0x3808) << 8) | this.reg(0x3809), height = (this.reg(0x380a) << 8) | this.reg(0x380b);
        const path = this.reg(0x501f), fmt = this.reg(0x4300);
        let kind = 'raw';
        if (path === 0x01 && (fmt & 0xf0) === 0x60) kind = 'rgb565';
        else if (path === 0x00 && (this.reg(0x3821) & 0x20)) kind = 'jpeg';
        else if (path === 0x00 && fmt === 0x10) kind = 'y8';
        else if (path === 0x00 && (fmt & 0xf0) === 0x30) kind = 'yuyv';
        return { kind, width, height };
    }
    /** The page's webcam (js/ui/webcam.mjs) as the picture: RGB bytes, w x h, the latest frame; null for the test
     *  pattern again.  (In _webcam: the worker mirror leaves it out of snapshots, js/worker/mirror.mjs SKIP.) */
    setPicture(rgb, w, h) { this._webcam = rgb ? { rgb, w, h } : null; this.webcamFrames = rgb ? (this.webcamFrames || 0) + 1 : 0; }
    /** The picture at time t (ms) as RGB bytes, width x height: the webcam's latest frame scaled to fill it, or the
     *  test pattern (eight colour bars, a white square crossing them). */
    picture(width, height, t = 0) {
        const cam = this._webcam;
        if (cam) {
            const rgb = new Uint8Array(width * height * 3);
            for (let y = 0; y < height; y++) {
                const sy = Math.min(cam.h - 1, Math.floor((y * cam.h) / height));
                for (let x = 0; x < width; x++) {
                    const sx = Math.min(cam.w - 1, Math.floor((x * cam.w) / width)), s = (sy * cam.w + sx) * 3, o = (y * width + x) * 3;
                    rgb[o] = cam.rgb[s]; rgb[o + 1] = cam.rgb[s + 1]; rgb[o + 2] = cam.rgb[s + 2];
                }
            }
            return rgb;
        }
        const bars = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0]];
        const rgb = new Uint8Array(width * height * 3), side = Math.max(2, Math.floor(height / 4));
        const sx = Math.floor(((t / 20) % Math.max(1, width - side))), sy = Math.floor((height - side) / 2);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const c = (x >= sx && x < sx + side && y >= sy && y < sy + side) ? [255, 255, 255] : bars[Math.min(7, Math.floor(x * 8 / width))];
            rgb.set(c, (y * width + x) * 3);
        }
        return rgb;
    }
    /** The frame the camera clocks out now, in its format (JPEG by js/devices/jpeg_encoder.mjs). */
    frame(t = 0) {
        const { kind, width, height } = this.output();
        this.captures++;
        let rgb = this.picture(width, height, t);
        // (espcamera's horizontal mirror and vertical flip, as the sensor applies them.)
        const fl = this.espConfig?.flags || 0;
        if (fl & 6) {
            const out = new Uint8Array(rgb.length);
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
                const sx = (fl & 2) ? width - 1 - x : x, sy = (fl & 4) ? height - 1 - y : y, o = (y * width + x) * 3, i = (sy * width + sx) * 3;
                out[o] = rgb[i]; out[o + 1] = rgb[i + 1]; out[o + 2] = rgb[i + 2];
            }
            rgb = out;
        }
        if (kind === 'rgb565') {
            const out = new Uint8Array(width * height * 2);
            for (let i = 0; i < width * height; i++) {
                const r = rgb[i * 3] >> 3, g = rgb[i * 3 + 1] >> 2, b = rgb[i * 3 + 2] >> 3;
                // (0x61: big-endian, {r[4:0], g[5:3]} first, {g[2:0], b[4:0]} second: as the guides show it, their
                // bitmaps read through ColorConverter(input_colorspace=RGB565_SWAPPED) on a little-endian board.)
                out[i * 2] = (r << 3) | (g >> 3);
                out[i * 2 + 1] = ((g & 7) << 5) | b;
            }
            return { kind, width, height, bytes: out };
        }
        const yuv = (i) => {
            const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
            return [Math.round(0.299 * r + 0.587 * g + 0.114 * b), Math.round(128 - 0.168736 * r - 0.331264 * g + 0.5 * b), Math.round(128 + 0.5 * r - 0.418688 * g - 0.081312 * b)];
        };
        if (kind === 'y8') {
            const out = new Uint8Array(width * height);
            for (let i = 0; i < width * height; i++) out[i] = yuv(i)[0];
            return { kind, width, height, bytes: out };
        }
        if (kind === 'yuyv') {
            const out = new Uint8Array(width * height * 2);
            for (let i = 0; i + 1 < width * height; i += 2) {
                const a = yuv(i), b = yuv(i + 1);
                out.set([a[0], Math.round((a[1] + b[1]) / 2), b[0], Math.round((a[2] + b[2]) / 2)], i * 2);
            }
            return { kind, width, height, bytes: out };
        }
        if (kind === 'jpeg') {
            // (Compressed on the chip; 0x4407, the quantisation scale the driver sets: lower is finer.)
            const qs = this.espConfig ? this.espConfig.quality : this.reg(0x4407) & 0x3f, quality = Math.max(10, Math.min(95, 100 - qs * 2));
            return { kind, width, height, bytes: encodeJpeg(rgb, width, height, quality) };
        }
        return { kind, width, height, bytes: new Uint8Array(0) };
    }
}
