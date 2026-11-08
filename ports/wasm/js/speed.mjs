// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/speed.mjs — the board speed setting.  The simulator runs Python far
// faster than a microcontroller, so code whose timing depends on the board
// being slow (a busy loop as a delay, animation that assumes a frame rate)
// can behave differently.  "About the real board" runs the VM for only a
// share of each frame (the frame budget, port/main.c), chosen so a simple
// loop runs at about the real chip's speed.  The share is measured, not
// computed: it depends on the computer and on how often frames come (about
// 60 a second on a page, many more in Node), so it's set by running a loop
// and adjusting (calibrate).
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
    circuitplayground_bluefruit: 'nrf52840',
};

export const FULL_BUDGET_US = 8000;        // the VM's default share of a frame (port/budget.h)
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
 * Bring a board to a speed by measuring and adjusting (three rounds at most).
 * run(code) runs a program and resolves with its console output; setBudget(us) sets the frame budget.
 * target: loops per second.  Returns { budgetUs, measured }.
 */
export async function calibrate({ run, setBudget, target }) {
    let budgetUs = FULL_BUDGET_US, measured = null, n = 300000;
    setBudget(budgetUs);
    await run(calibrationProgram(50000));               // a first run warms up the interpreter: not measured
    for (let round = 0; round < 5; round++) {
        measured = parseCalibration(await run(calibrationProgram(n)));
        if (!measured || Math.abs(measured - target) / target < 0.15) break;
        const next = nextBudget(budgetUs, measured, target);
        if (next === budgetUs) break;                    // already at the limit (full speed, or the smallest share)
        const expected = measured * next / budgetUs;
        budgetUs = next;
        setBudget(budgetUs);
        n = Math.min(2000000, expected * 0.3);           // about 0.3 s of looping at the new speed
    }
    return { budgetUs, measured };
}
