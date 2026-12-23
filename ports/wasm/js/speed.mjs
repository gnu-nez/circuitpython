// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/speed.mjs — the board speed setting.  The simulator runs Python far
// faster than a microcontroller, so code whose timing depends on the board
// being slow (a busy loop as a delay, animation that assumes a frame rate)
// can behave differently.  "About the real board" runs the VM for only a
// share of the time (the frame budget, port/main.c), chosen so a simple
// loop runs at about the real chip's speed.  The share is measured, not
// computed: it depends on the computer, so it's set by running a loop and
// adjusting (calibrate).
//
// The budget is the VM's microseconds for each 1/60 s of real time, and each
// frame gets its part of it by how long it's been since the last frame
// (frameBudget).  Frames don't come at a steady rate: a browser gives a page
// 60 a second or 120 (the screen's rate), fewer when it's busy, a hidden tab
// about one; the Node hosts many more.  A fixed share of each frame made the
// board's speed follow the frame rate: under xvfb, which delivers between 30
// and 60 a second, "about the real board" came out anywhere from 35k to 200k
// loops a second on the same computer (review finding R2).
//
// The real chips' speeds are estimates of `for i in range(n): pass`
// iterations per second on CircuitPython: the RP2040's taken as about 350k,
// the others scaled from it by a published MicroPython/CircuitPython
// benchmark (scruss.com, 2025: an RP2040 at 125 MHz ~18-20 s, a SAMD21 at
// 48 MHz ~81 s, an STM32F411 (Cortex-M4) at 96 MHz ~21 s) and by clock speed
// for the rest.  Take them as within a factor of two.

export const CHIP_LOOPS_PER_SECOND = {
    samd21: 80000,        // 48 MHz Cortex-M0+: ~4.4x slower than the RP2040
    samd51: 420000,       // 120 MHz Cortex-M4F
    esp32s2: 450000,      // 240 MHz Xtensa LX7
    rp2040: 350000,       // 125 MHz Cortex-M0+ (the anchor)
    nrf52840: 240000,     // 64 MHz Cortex-M4F
};

export const BOARD_CHIP = {
    circuitplayground_express: 'samd21',
    adafruit_pyportal: 'samd51', adafruit_pyportal_titano: 'samd51',
    'adafruit_magtag_2.9_grayscale': 'esp32s2',
    pimoroni_galactic_unicorn: 'rp2040', pimoroni_cosmic_unicorn: 'rp2040', pimoroni_stellar_unicorn: 'rp2040',
    adafruit_feather_rp2040_rfm: 'rp2040', adafruit_feather_rp2040_rfm69: 'rp2040',
    adafruit_fruit_jam: 'rp2350',
    circuitplayground_bluefruit: 'nrf52840',
};

export const FULL_BUDGET_US = 8000;        // the VM's default share of a frame (port/budget.h)
export const FRAME_MS = 1000 / 60;         // the time a budget is for

/**
 * The VM's share of one frame: the board speed's budget (microseconds for each 1/60 s), scaled by the
 * time since the last frame (ms).  The default (0) and full speed stay as they are; the result is
 * at most the full frame budget.  A gap counts for MAX_GAP_MS at most: the browser leaves frames
 * undelivered for 150 to 250 ms now and then (under xvfb, several times in a few seconds: counted
 * for 50 ms at most, they cost a half-second loop up to a third of its speed), and a real board
 * would have run meanwhile; a longer gap is a stall, not owed in full.  (Frames stop while the
 * board is idle: the host starts again from one frame's share, so the first frame of a program
 * doesn't run a short loop in one burst.)
 */
export const MAX_GAP_MS = 250;
export function frameBudget(budgetUs, sinceMs) {
    if (!budgetUs || budgetUs >= FULL_BUDGET_US) return budgetUs;
    const us = Math.round(budgetUs * Math.min(MAX_GAP_MS, Math.max(0, sinceMs)) / FRAME_MS);
    return Math.max(1, Math.min(FULL_BUDGET_US, us));
}

/**
 * How finely the clock moves (µs): Chrome's and Node's performance.now() by microseconds; Safari's by whole
 * milliseconds (its timer precision, cut for privacy).  The VM times its share of a frame by that clock, so with
 * a millisecond clock a share smaller than one runs until the clock next moves: about a millisecond, whatever it
 * was asked ("about the real board" ran the CPX at four times its speed in WebKit, the calibration's shares
 * down to 5 µs changing nothing).  Watched for six moves, or 20 ms at most.
 */
export function clockStepUs(now = () => performance.now()) {
    let last = now(), min = Infinity, moves = 0;
    const until = last + 20;
    while (moves < 6) {
        const t = now();
        if (t !== last) { min = Math.min(min, t - last); last = t; moves++; }
        if (t >= until) break;
    }
    return Number.isFinite(min) ? Math.max(1, Math.round(min * 1000)) : 1000;
}

/**
 * Shares saved up, for a clock too coarse for them: a frame's share smaller than the clock's step isn't run
 * (next() gives null: the frame leaves the VM alone) but added to the next ones, until together they make a step;
 * then they run as one.  The same time on average, in fewer, larger shares the clock can measure.  A fine clock
 * (a step under 100 µs), the default share (0) and full speed: every frame's share as it comes.
 */
export class SharesSaved {
    constructor(stepUs = clockStepUs()) { this.stepUs = stepUs; this.owed = 0; }
    next(budgetUs) {
        if (this.stepUs < 100 || !budgetUs || budgetUs >= FULL_BUDGET_US) { this.owed = 0; return budgetUs; }
        this.owed += budgetUs;
        if (this.owed < this.stepUs) return null;
        const share = Math.min(FULL_BUDGET_US, this.owed);
        this.owed = 0;
        return share;
    }
}

export const MARK = '\u0002speed';         // the calibration program's output line: hidden from the console

/** The real board's estimated speed (loops per second), or null (the generic board). */
export const realSpeed = (boardId) => CHIP_LOOPS_PER_SECOND[BOARD_CHIP[boardId]] ?? null;

/** A program that measures how fast a simple loop runs here, and prints MARK and the loops per second. */
export const calibrationProgram = (n) => `import time
t = time.monotonic_ns()
for i in range(${Math.max(1000, Math.round(n))}):
    pass
print("${MARK}", ${Math.max(1000, Math.round(n))} * 1000000000 // max(1, time.monotonic_ns() - t))
`;

/** The loops per second in a line of console output, or null. */
export function parseCalibration(text) {
    const m = text.match(/\u0002speed (\d+)/);
    return m ? Number(m[1]) : null;
}

/** The next frame budget: from the current one and the speed measured with it, toward the target. */
export function nextBudget(budgetUs, measured, target) {
    if (!measured || !target) return budgetUs;
    const b = Math.round(budgetUs * target / measured);
    return Math.max(5, Math.min(FULL_BUDGET_US, b));
}

/**
 * Bring a board to a speed by measuring and adjusting (five rounds at most).
 * run(code) runs a program and resolves with its console output; setBudget(us) sets the frame budget.
 * target: loops per second.  Returns { budgetUs, measured, rounds }: rounds lists each
 * measurement with the budget it ran at.
 *
 * The first measurement is at a share (START_BUDGET_US), not at full speed: full speed is a whole
 * frame's budget however often frames come, and its long frames come less often, so a loop at
 * full speed says little about a share (scaling from it overshot the target about twofold).  Each
 * round loops for about half a second: shorter ones were too noisy to adjust by.
 */
export const START_BUDGET_US = 2000;
export async function calibrate({ run, setBudget, target }) {
    let budgetUs = START_BUDGET_US, measured = null, n = 150000;
    const rounds = [];
    setBudget(FULL_BUDGET_US);
    // A first run warms up the interpreter, not measured: long enough for the browser to finish
    // optimizing the build's code (after 50,000 loops, the first round still ran on slower code
    // and the next overshot by a third more).
    await run(calibrationProgram(600000));
    setBudget(budgetUs);
    for (let round = 0; round < 5; round++) {
        measured = parseCalibration(await run(calibrationProgram(n)));
        rounds.push({ budgetUs, measured });
        if (!measured || Math.abs(measured - target) / target < 0.15) break;
        const next = nextBudget(budgetUs, measured, target);
        if (next === budgetUs) break;                    // already at the limit (full speed, or the smallest share)
        const expected = measured * next / budgetUs;
        budgetUs = next;
        setBudget(budgetUs);
        n = Math.min(2000000, expected * 0.5);           // about 0.5 s of looping at the new speed
    }
    return { budgetUs, measured, rounds };
}
