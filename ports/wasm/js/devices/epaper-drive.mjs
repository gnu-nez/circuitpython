// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/epaper-drive.mjs — what a waveform does to an e-paper pixel's
// grey, shared by the SSD1680 and IL0373 models.
//
// A pixel's grey p runs from 0 (black) to 1 (white).  While a voltage V is
// across it (positive: the source above VCOM), its pigment moves toward black
// (V > 0) or white (V < 0), fast at first and slower as it gets there:
//
//     p <- p + (target - p) * (1 - exp(-RATE * |V| * seconds))
//
// so a long drive saturates, short ones in the middle make the greys, and a
// waveform without a reset leaves the old image showing (ghosting).  The
// panel shows round(p * 3).  Pigment physics beyond that (temperature, DC
// balance, the panel's own nonlinearity) isn't simulated.
//
// RATE is one constant for every panel, set so that all three tables the
// MagTag's board.c sends give black, dark grey, light grey and white for
// CircuitPython's four levels, from any previous image: the SSD1680's two
// (FPC-A005 and FPC-7519; at 15 V they work for RATE 0.45 to 1.1, with the
// frame-rate assumption in ssd1680-waveform.mjs) and the IL0373's (at 11 V
// and 50 Hz, 0.5 to 1.9).  0.8 is inside all three ranges.

export const RATE_PER_VOLT_SECOND = 0.8;

/**
 * Run waveforms over every starting grey.
 * @param {Array<Array<{v: number, s: number}>>} luts  per waveform, its
 *        segments in order: v the volts across the pixel, s the seconds
 * @returns {{table: number[][], steps: {atMs: number, levels: number[][]}[], ms: number}}
 *        table[lut][start] the level (0..3) each waveform leaves from each
 *        starting level; steps the levels as time goes (for the flash); ms
 *        the longest waveform
 */
export function runWaveforms(luts, { maxSteps = 120 } = {}) {
    const bounds = new Set([0]);
    const totals = luts.map((segs) => { let t = 0; for (const g of segs) { t += g.s; bounds.add(+t.toFixed(9)); } return t; });
    const times = [...bounds].sort((a, b) => a - b);
    const p = luts.map(() => [0, 1, 2, 3].map((s) => s / 3));
    const levels = () => p.map((row) => row.map((x) => Math.max(0, Math.min(3, Math.round(x * 3)))));
    const voltsAt = (segs, t) => { let acc = 0; for (const g of segs) { if (t < acc + g.s) return g.v; acc += g.s; } return 0; };
    const steps = [];
    for (let k = 0; k + 1 < times.length; k++) {
        const t0 = times[k], t1 = times[k + 1], dt = t1 - t0, mid = (t0 + t1) / 2;
        luts.forEach((segs, l) => {
            const v = voltsAt(segs, mid);
            if (!v) return;
            const target = v > 0 ? 0 : 1;
            const w = 1 - Math.exp(-RATE_PER_VOLT_SECOND * Math.abs(v) * dt);
            for (let s = 0; s < 4; s++) p[l][s] += (target - p[l][s]) * w;
        });
        steps.push({ atMs: t1 * 1000, levels: levels() });
    }
    // At most maxSteps steps for the flash (always keeping the last).
    const every = Math.max(1, Math.ceil(steps.length / maxSteps));
    const kept = steps.filter((_, i) => i % every === every - 1 || i === steps.length - 1);
    return { table: levels(), steps: kept, ms: Math.max(0, ...totals) * 1000 };
}
