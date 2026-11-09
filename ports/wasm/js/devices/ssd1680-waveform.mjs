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
// The drive model is deliberately simple (pigment movement, temperature and
// DC balance aren't simulated): each pixel's grey p runs from 0 (black) to 1
// (white); during a frame VSH1 and VSH2 drive it darker and VSL lighter, at
// DRIVE_PER_SECOND scaled by the voltage (VSH1 and VSL at 15 V, VSH2 at 5 V,
// board.c's source voltages), and it can't go past black or white.  The panel
// shows round(p * 3).  A waveform with a reset phase (both of board.c's do)
// ends the same whatever the pixel was; one without shows the old image
// through (ghosting).  DRIVE_PER_SECOND is set so that both of board.c's
// tables (the FPC-A005 panel's and the FPC-7519's) give black, dark grey,
// light grey and white for LUT0, LUT2, LUT1 and LUT3; a table with its polarity
// or its levels the wrong way round then shows the wrong greys, as a panel
// would.

export const LUT_BYTES = 153;
const DRIVE_PER_SECOND = 7.0;            // grey (0..1) per second at 15 V
const VOLTS = { vsh1: 15, vsh2: 5, vsl: 15 };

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

// How far a phase moves a pixel's grey: VSH1/VSH2 darker, VSL lighter, VSS none.
function drive(v, seconds) {
    const per = DRIVE_PER_SECOND * seconds;
    if (v === 1) return -per * VOLTS.vsh1 / 15;
    if (v === 3) return -per * VOLTS.vsh2 / 15;
    if (v === 2) return per * VOLTS.vsl / 15;
    return 0;
}

/**
 * The grey levels each waveform leaves, from each starting level:
 * table[lut][start] = level (0..3), and the timeline for the refresh flash:
 * steps [{ atMs, levels: table at that time }], one per phase.
 */
export function waveformTable(decoded) {
    const table = [[], [], [], []];
    const steps = [];
    const p = [0, 1, 2, 3].map(() => [0, 1, 2, 3].map((start) => start / 3));
    let atMs = 0;
    const snapshot = () => p.map((row) => row.map((x) => Math.max(0, Math.min(3, Math.round(x * 3)))));
    for (const ph of decoded.phases) {
        const seconds = ph.frames / ph.hz;
        for (let lut = 0; lut < 4; lut++) {
            const d = drive(ph.lut[lut], seconds);
            for (let s = 0; s < 4; s++) p[lut][s] = Math.max(0, Math.min(1, p[lut][s] + d));
        }
        atMs += seconds * 1000;
        steps.push({ atMs, levels: snapshot() });
    }
    const end = snapshot();
    for (let lut = 0; lut < 4; lut++) table[lut] = end[lut];
    return { table, steps };
}
