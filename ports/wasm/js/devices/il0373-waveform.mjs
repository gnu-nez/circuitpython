// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/il0373-waveform.mjs — what the IL0373's waveform tables do to
// the glass (the original MagTag's panel).
//
// From the IL0373 datasheet (Good Display, 2016-04-07):
// - with panel setting (0x00) REG_EN (bit 5) the tables come from registers
//   0x20-0x24, not OTP; with BWR (bit 4) the panel is black/white, and each
//   pixel's DTM1 bit ("old") and DTM2 bit ("new") pick its table: white to
//   white (0x21, both 1), black to white (0x22), white to black (0x23), black
//   to black (0x24).  CircuitPython's levels (luma bit 7 in DTM1, bit 6 in
//   DTM2) therefore use BB for black, BW for dark grey, WB for light grey and
//   WW for white;
// - each table: 7 groups of 6 bytes, a level selection for 4 phases (bits
//   7-6 first), the 4 phases' frames, and the times to repeat the group.
//   Pixel tables: 00 GND, 01 VDH, 10 VDL, 11 VDHR.  The VCOM table (0x20):
//   00 VCM_DC, 01 VDH + VCM_DC, 10 VDL + VCM_DC, 11 floating;
// - VDH, VDL and VDHR come from the power setting (0x01, bytes 3-5): 2.4 V +
//   0.2 V a step, to 11 V;
// - the frame rate comes from the PLL (0x30): M (bits 5-3) and N (bits 2-0),
//   about 200 * M / (7 * N) Hz by the datasheet's table (0x3C, board.c's,
//   M 7 N 4: 50 Hz);
// - when all the states are done the driver sends 2 more frames at 0 V.
//
// So, unlike the SSD1680's, the IL0373's refresh time follows from the
// tables and the datasheet alone: board.c's take 100 frames + 2 at 50 Hz,
// 2.04 s.  The greys come from js/devices/epaper-drive.mjs, with the voltage
// across each pixel (its table's source level minus VCOM's), frame by frame.

import { runWaveforms } from './epaper-drive.mjs';

export const PIXEL_TABLES = [0x24, 0x22, 0x23, 0x21];    // by level: BB (0), BW (1), WB (2), WW (3)

/** Frame rate of the PLL setting, in Hz (the datasheet's table, ~200 M / 7 N). */
export function frameRateHz(pll = 0x3C) {
    const m = (pll >> 3) & 7, n = pll & 7;
    return m && n ? 200 * m / (7 * n) : 50;
}

/** VDH, VDL (as a magnitude) and VDHR from the power setting's bytes (0x01). */
export function powerVolts(bytes) {
    const v = (x, dflt) => (x == null ? dflt : 2.4 + Math.min(x & 0x3F, 0x2B) * 0.2);
    return { vdh: v(bytes?.[2], 10), vdl: v(bytes?.[3], 10), vdhr: v(bytes?.[4], 3) };
}

/** A table's level code for each frame, in order (groups, repeats, phases). */
export function framesOf(bytes) {
    const out = [];
    if (!bytes) return out;
    for (let g = 0; g < 7 && g * 6 + 5 < bytes.length; g++) {
        const b = bytes.subarray ? bytes.subarray(g * 6, g * 6 + 6) : bytes.slice(g * 6, g * 6 + 6);
        for (let r = 0; r < b[5]; r++) {
            for (let ph = 0; ph < 4; ph++) {
                const code = (b[0] >> (6 - 2 * ph)) & 0x03;
                for (let f = 0; f < b[1 + ph]; f++) out.push(code);
            }
        }
    }
    return out;
}

/**
 * The tables' effect: { table[level][start] = level, steps, frames, ms, hz }.
 * luts: { 0x20: bytes, 0x21: bytes, ... }; pll: the 0x30 byte; power: 0x01's bytes.
 */
export function il0373Waveform(luts, pll, power) {
    const hz = frameRateHz(pll);
    const volts = powerVolts(power);
    const src = [0, volts.vdh, -volts.vdl, volts.vdhr];          // pixel table levels
    const com = [0, volts.vdh, -volts.vdl, 0];                   // VCOM table levels (DC offset left out; floating as 0)
    const vcom = framesOf(luts[0x20]);
    const perLevel = PIXEL_TABLES.map((reg) => framesOf(luts[reg]));
    const frames = Math.max(vcom.length, ...perLevel.map((f) => f.length)) + 2;   // + 2 frames at 0 V
    const dt = 1 / hz;
    const segs = perLevel.map((codes) => Array.from({ length: frames }, (_, f) => ({
        v: (f < codes.length ? src[codes[f]] : 0) - (f < vcom.length ? com[vcom[f]] : 0), s: dt })));
    const { table, steps } = runWaveforms(segs);
    return { table, steps, frames, hz, ms: frames * 1000 / hz, volts };
}
