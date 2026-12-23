// sim_tests/analyzer/test_pio_emu.mjs — the PIO emulator the logic analyzer draws rp2pio pins with
// (js/analyzer/pio-emu.mjs), on programs assembled by Adafruit's adafruit_pioasm, each with its
// result worked out by hand from the RP2040 datasheet's timing rules.
//   node sim_tests/analyzer/test_pio_emu.mjs
import { PioMachine, fifoWords } from '../../js/analyzer/pio-emu.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rises = (es) => es.filter(([, v]) => v === 1).map(([c]) => c);

// set pins, 1 [3] / set pins, 0 [3]: a square wave, 8 cycles a period.
{
    const r = new PioMachine([58113, 58112], { pins: { set: [2, 1] } }).run(new Uint32Array(0), { maxCycles: 40 });
    const e = r.edges.get(2) || [];
    check(eq(e.slice(0, 5), [[0, 1], [4, 0], [8, 1], [12, 0], [16, 1]]) && r.ended === 'limit', `square wave (set with delays): ${JSON.stringify(e.slice(0, 5))}, ${r.ended}`);
}

// out pins, 1 side 0 / nop side 1, autopull 8 bits MSB first: 0xA5 bit by bit, a clock on side-set.
{
    const r = new PioMachine([24577, 45122], { pins: { out: [3, 1], sideset: [4, 1] }, auto_pull: true, pull_threshold: 8, out_shift_right: false })
        .run(fifoWords(new Uint8Array([0xA5]), 1));
    const data = r.edges.get(3) || [], clock = r.edges.get(4) || [];
    check(eq(data, [[0, 1], [2, 0], [4, 1], [6, 0], [10, 1], [12, 0], [14, 1]]), `out with autopull, MSB first: 0xA5 on the data pin ${JSON.stringify(data)}`);
    check(eq(rises(clock), [1, 3, 5, 7, 9, 11, 13, 15]) && r.cycles === 16 && r.ended === 'drained',
        `side-set clock: rising at ${rises(clock).join(',')}; then it stalls on the empty FIFO at cycle ${r.cycles} (${r.ended}), side-set still asserted`);
}

// set x, 3 / loop: set pins, 1 / set pins, 0 / jmp x-- loop: four pulses.
{
    const r = new PioMachine([57379, 57345, 57344, 65, 4], { pins: { set: [5, 1] } }).run(new Uint32Array(0), { maxCycles: 50 });
    check(eq(rises(r.edges.get(5) || []), [1, 4, 7, 10]), `jmp x-- counts four pulses: rising at ${rises(r.edges.get(5) || []).join(',')}`);
}

// Adafruit's WS2812 program: a 1 bit is high 9 cycles, a 0 bit 4, each bit 16 cycles.
{
    const r = new PioMachine([26145, 4899, 5120, 42050], { pins: { sideset: [6, 1] }, auto_pull: true, pull_threshold: 8, out_shift_right: false, wrap_target: 0, wrap: 3 })
        .run(fifoWords(new Uint8Array([0x80]), 1));
    const e = r.edges.get(6) || [];
    const highs = []; for (let i = 0; i + 1 < e.length; i += 2) if (e[i][1] === 1) highs.push(e[i + 1][0] - e[i][0]);
    const starts = rises(e);
    check(highs[0] === 9 && highs.slice(1, 8).every((h) => h === 4) && starts[1] - starts[0] === 16,
        `WS2812: bit 1 high ${highs[0]} cycles, bit 0 high ${highs[1]}, a bit every ${starts[1] - starts[0]} cycles; ${r.ended}`);
}

// A byte or a halfword written to the FIFO arrives repeated across the 32-bit word (the RP2040's bus).
check(fifoWords(new Uint8Array([0xA5]), 1)[0] === 0xA5A5A5A5 && fifoWords(new Uint8Array([0x34, 0x12]), 2)[0] === 0x12341234
    && fifoWords(new Uint8Array([1, 2, 3, 4]), 4)[0] === 0x04030201, 'FIFO words: narrow writes repeated across the word, 32-bit little-endian');

console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
