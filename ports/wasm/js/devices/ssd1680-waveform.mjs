// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ssd1680-waveform.mjs — what the SSD1680's waveform table (LUT,
// command 0x32, 153 bytes) does to the glass.
//
// From the SSD1680 datasheet (Rev 0.14, sections 6.5-6.7):
// - a pixel's two RAM bits pick its waveform: LUT = 2 * red + bw (bw = 1 is
//   white), so CircuitPython's grey levels (luma bit 7 in the BW RAM, bit 6
//   in the red RAM) use LUT0 for black, LUT2 dark grey, LUT1 light grey,
//   LUT3 white;
// - bytes 0-59: VS[nX-LUTm], LUT0..LUT4 x groups 0..11, a byte per group with
//   phases A..D in bits 7-6, 5-4, 3-2, 1-0: 00 VSS, 01 VSH1, 10 VSL, 11 VSH2
//   (LUT4 is VCOM, not modelled);
// - bytes 60-143: groups 0..11, 7 bytes each: TP[A], TP[B], SR[AB], TP[C],
//   TP[D], SR[CD], RP (frames per phase; SR and RP mean count + 1 times):
//   the group runs (A, B) x (SR[AB] + 1), then (C, D) x (SR[CD] + 1), and all
//   of that RP + 1 times;
// - bytes 144-149: FR[n], a nibble per group (high nibble first), codes 0..7
//   for 25 to 200 Hz; bytes 150-152: XON (not modelled).
//
// The datasheet gives FR's range but not its table, so FR code f is taken as
// (f + 1) * 25 Hz (25 Hz at 0, 200 Hz at 7): an assumption, and with it the
// refresh's duration is an estimate.
//
// What the waveforms do to a pixel is js/devices/epaper-drive.mjs's drive
// model, with the source voltages the driver set (command 0x04: VSH1, VSH2,
// VSL; the datasheet's power-on values, 15, 5 and -15 V, until it does).  A
// table with its polarity or its levels the wrong way round then shows the
// wrong greys, and one without a reset phase leaves ghosts, as a panel would.

export const LUT_BYTES = 153;
import { runWaveforms } from './epaper-drive.mjs';

/** Frame rate of FR code f, in Hz (an assumption: see above). */
export const frameRateHz = (f) => (Math.min(7, f) + 1) * 25;

/** Decode the 153 bytes: { phases: [{ lut: [v0..v3], frames, hz }], frames, ms }. */
export function decodeLut(bytes) {
    if (!bytes || bytes.length < LUT_BYTES) return null;
    const vs = (lut, group, phase) => (bytes[lut * 12 + group] >> (6 - 2 * phase)) & 0x03;
    const phases = [];
    let frames = 0, ms = 0;
    for (let g = 0; g < 12; g++) {
        const t = bytes.slice(60 + g * 7, 60 + g * 7 + 7);
        const [tpa, tpb, srab, tpc, tpd, srcd, rp] = t;
        const fr = (bytes[144 + (g >> 1)] >> (g & 1 ? 0 : 4)) & 0x0F;
        const hz = frameRateHz(fr);
        for (let r = 0; r <= rp; r++) {
            for (let s = 0; s <= srab; s++) {
                if (tpa) phases.push({ lut: [0, 1, 2, 3].map((l) => vs(l, g, 0)), frames: tpa, hz });
                if (tpb) phases.push({ lut: [0, 1, 2, 3].map((l) => vs(l, g, 1)), frames: tpb, hz });
            }
            for (let s = 0; s <= srcd; s++) {
                if (tpc) phases.push({ lut: [0, 1, 2, 3].map((l) => vs(l, g, 2)), frames: tpc, hz });
                if (tpd) phases.push({ lut: [0, 1, 2, 3].map((l) => vs(l, g, 3)), frames: tpd, hz });
            }
        }
    }
    for (const p of phases) { frames += p.frames; ms += p.frames * 1000 / p.hz; }
    return { phases, frames, ms };
}

/** Volts of command 0x04's three bytes (VSH1, VSH2, VSL), from the datasheet's tables. */
export function sourceVolts(bytes) {
    const vsh = (x) => (x & 0x80) ? 2.4 + ((x & 0xFF) - 0x8E) * 0.1 : 9 + (x - 0x23) * 0.2;
    if (!bytes || bytes.length < 3) return { vsh1: 15, vsh2: 5, vsl: 15 };
    return { vsh1: vsh(bytes[0]), vsh2: vsh(bytes[1]), vsl: 5 + (bytes[2] - 0x0A) * 0.25 };
}

/**
 * The grey levels each waveform leaves, from each starting level:
 * table[lut][start] = level (0..3), and the timeline for the refresh flash:
 * steps [{ atMs, levels: table at that time }].  VS codes: 00 VSS, 01 VSH1,
 * 10 VSL, 11 VSH2.
 */
export function waveformTable(decoded, volts = sourceVolts(null)) {
    const v = [0, volts.vsh1, -volts.vsl, volts.vsh2];
    const luts = [0, 1, 2, 3].map((l) => decoded.phases.map((ph) => ({ v: v[ph.lut[l]], s: ph.frames / ph.hz })));
    const { table, steps } = runWaveforms(luts);
    return { table, steps };
}
