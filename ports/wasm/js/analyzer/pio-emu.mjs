// js/analyzer/pio-emu.mjs — an RP2040/RP2350 PIO state machine, run so the logic analyzer can draw
// the pins an rp2pio state machine drives (the program, its configuration, the words written to its
// TX FIFO).  It follows the RP2040 datasheet's PIO chapter: the nine instructions (JMP, WAIT, IN,
// OUT, PUSH, PULL, MOV, IRQ, SET), side-set (with the optional enable bit) and delay, wrap, both
// shift registers with autopull and autopush and their thresholds, the clock (one instruction a
// cycle at the state machine's frequency).  Side-set takes effect when an instruction issues, even
// if it then stalls.
//
// What it doesn't model (the analyzer's notes say so): WAITs on pins or IRQs pass at once (no other
// state machine or outside signal is modelled to release them), IRQ flags, PINDIRS (a pin is drawn
// at its level, whatever its direction), the RX FIFO's limit (it never fills), and OUT/MOV EXEC.
//
//   const sm = new PioMachine(program, cfg)   // program: 16-bit instruction words
//   const { edges, cycles, ended } = sm.run(words, { maxCycles })
//     edges: Map pin -> [[cycle, level], ...] (each change), cycles: how many ran,
//     ended: 'drained' (stalled on an empty TX FIFO with nothing more to send) or 'limit'.

const u32 = (v) => v >>> 0;
const mask = (n) => (n >= 32 ? 0xFFFFFFFF : ((1 << n) >>> 0) - 1);
function reverse32(v) {
    let r = 0;
    for (let i = 0; i < 32; i++) { r = (r << 1) | (v & 1); v >>>= 1; }
    return u32(r);
}

/** The state machine's configuration (from rp2pio's StateMachine, as the stand-in sends it). */
function normalize(cfg, length) {
    const pins = cfg.pins || {};
    const group = (k) => (Array.isArray(pins[k]) ? { base: pins[k][0], count: pins[k][1] } : null);
    const ss = group('sideset');
    const wrap = Number.isInteger(cfg.wrap) && cfg.wrap >= 0 ? cfg.wrap : length - 1;
    return {
        out: group('out'), set: group('set'), sideset: ss, in: group('in'),
        sidesetBits: ss ? ss.count + (cfg.sideset_enable ? 1 : 0) : 0,
        sidesetOpt: Boolean(ss && cfg.sideset_enable),
        autoPull: Boolean(cfg.auto_pull), pullThreshold: cfg.pull_threshold || 32,
        autoPush: Boolean(cfg.auto_push), pushThreshold: cfg.push_threshold || 32,
        outRight: cfg.out_shift_right !== false, inRight: cfg.in_shift_right !== false,
        wrapTarget: cfg.wrap_target || 0, wrap,
        jmpPin: Number.isInteger(cfg.jmp_pin) ? cfg.jmp_pin : null,
        initial: cfg.initial || {},
    };
}

export class PioMachine {
    constructor(program, cfg) {
        this.program = Uint16Array.from(program);
        this.cfg = normalize(cfg || {}, this.program.length);
    }

    /** Run until the TX FIFO is drained (the program stalls wanting more) or maxCycles. */
    run(words, { maxCycles = 2_000_000 } = {}) {
        const c = this.cfg, prog = this.program;
        const levels = new Map(), edges = new Map();
        const setPin = (pin, v, cycle) => {
            v = v ? 1 : 0;
            if (levels.get(pin) === v) return;
            levels.set(pin, v);
            if (!edges.has(pin)) edges.set(pin, []);
            edges.get(pin).push([cycle, v]);
        };
        // Initial levels (the pins' initial states), at cycle 0, not counted as changes.
        for (const [k, g] of [['out', c.out], ['set', c.set], ['sideset', c.sideset]]) {
            if (!g) continue;
            const s = c.initial[k] || 0;
            for (let i = 0; i < g.count; i++) if (!levels.has(g.base + i)) levels.set(g.base + i, (s >> i) & 1);
        }
        const initialLevels = new Map(levels);
        const writeGroup = (g, value, cycle) => { if (g) for (let i = 0; i < g.count; i++) setPin(g.base + i, (value >>> i) & 1, cycle); };
        const readIn = () => { let v = 0; const g = c.in; if (g) for (let i = 0; i < 32; i++) v |= (levels.get(g.base + i) || 0) << i; return u32(v); };

        let pc = 0, x = 0, y = 0;                    // (the program as assembled: from 0)
        let osr = 0, osrCount = 32, isr = 0, isrCount = 0;
        let tx = 0;                                   // next word of `words`
        const rx = [];
        let delay = 0, cycle = 0, ended = 'limit';
        const txEmpty = () => tx >= words.length;
        const pull = () => { osr = u32(words[tx++]); osrCount = 0; };

        for (; cycle < maxCycles; cycle++) {
            if (delay > 0) { delay--; continue; }
            const ins = prog[pc];
            // Side-set and delay: the 5-bit field, side-set in its top bits.
            const field = (ins >> 8) & 0x1F, delayBits = 5 - c.sidesetBits;
            const d = field & mask(delayBits);
            if (c.sidesetBits) {
                const ss = field >> delayBits;
                const enabled = !c.sidesetOpt || ((ss >> (c.sidesetBits - 1)) & 1);
                if (enabled) writeGroup(c.sideset, c.sidesetOpt ? ss & mask(c.sidesetBits - 1) : ss, cycle);
            }
            const op = ins >> 13, a = (ins >> 5) & 7, n0 = ins & 0x1F, n = n0 || 32;
            let next = pc === c.wrap ? c.wrapTarget : pc + 1, stall = false;
            switch (op) {
            case 0: { // JMP
                let take;
                switch (a) {
                case 0: take = true; break;
                case 1: take = x === 0; break;
                case 2: take = x !== 0; x = u32(x - 1); break;
                case 3: take = y === 0; break;
                case 4: take = y !== 0; y = u32(y - 1); break;
                case 5: take = x !== y; break;
                case 6: take = c.jmpPin !== null && Boolean(levels.get(c.jmpPin)); break;
                default: take = osrCount < c.pullThreshold;
                }
                if (take) next = n0;
                break;
            }
            case 1: break;            // WAIT: passes (see above)
            case 2: { // IN
                const src = [readIn(), x, y, 0, 0, 0, isr, osr][a] & mask(n);
                if (n === 32) isr = u32(src);
                else isr = c.inRight ? u32((isr >>> n) | (src << (32 - n))) : u32((isr << n) | src);
                isrCount = Math.min(32, isrCount + n);
                if (c.autoPush && isrCount >= c.pushThreshold) { rx.push(isr); isr = 0; isrCount = 0; }
                break;
            }
            case 3: { // OUT
                if (c.autoPull && osrCount >= c.pullThreshold) {
                    if (txEmpty()) { stall = true; break; }
                    pull();
                }
                let v;
                if (c.outRight) { v = osr & mask(n); osr = n === 32 ? 0 : osr >>> n; }
                else { v = n === 32 ? osr : osr >>> (32 - n); osr = n === 32 ? 0 : u32(osr << n); }
                osrCount = Math.min(32, osrCount + n);
                switch (a) {
                case 0: writeGroup(c.out, v, cycle); break;
                case 1: x = u32(v); break;
                case 2: y = u32(v); break;
                case 5: next = v & 0x1F; break;
                case 6: isr = u32(v); isrCount = n; break;
                default: break;    // NULL, PINDIRS, EXEC
                }
                break;
            }
            case 4: { // PUSH / PULL
                const isPull = (ins >> 7) & 1, ifFlag = (ins >> 6) & 1, block = (ins >> 5) & 1;
                if (isPull) {
                    if (ifFlag && osrCount < c.pullThreshold) break;
                    if (txEmpty()) { if (block) stall = true; else { osr = x; osrCount = 0; } break; }
                    pull();
                } else {
                    if (ifFlag && isrCount < c.pushThreshold) break;
                    rx.push(isr); isr = 0; isrCount = 0;
                }
                break;
            }
            case 5: { // MOV
                const how = (ins >> 3) & 3, src = ins & 7;
                let v = [readIn(), x, y, 0, 0, txEmpty() ? 0xFFFFFFFF : 0, isr, osr][src];
                if (how === 1) v = u32(~v); else if (how === 2) v = reverse32(v);
                switch (a) {
                case 0: writeGroup(c.out, v, cycle); break;
                case 1: x = u32(v); break;
                case 2: y = u32(v); break;
                case 5: next = v & 0x1F; break;
                case 6: isr = u32(v); isrCount = 0; break;
                case 7: osr = u32(v); osrCount = 0; break;
                default: break;    // PINDIRS (RP2350), EXEC
                }
                break;
            }
            case 6: break;            // IRQ: not modelled
            default: { // SET
                switch (a) {
                case 0: writeGroup(c.set, n0, cycle); break;
                case 1: x = n0; break;
                case 2: y = n0; break;
                default: break;    // PINDIRS
                }
            }
            }
            if (stall) {
                // Stalled on an empty FIFO with nothing more to come: the transfer is over.
                if (txEmpty()) { ended = 'drained'; break; }
                continue;
            }
            pc = next;
            delay = d;
        }
        return { edges, initialLevels, cycles: cycle, ended, rx };
    }
}

/** A buffer's bytes as the TX FIFO's 32-bit words: a narrower element repeated across the word, as
 *  the RP2040's bus does with a narrow write (rp2pio's DMA moves one element a transfer). */
export function fifoWords(bytes, itemsize = 4) {
    const n = Math.floor(bytes.length / itemsize), out = new Uint32Array(n);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, n * itemsize);
    for (let i = 0; i < n; i++) {
        if (itemsize === 1) out[i] = dv.getUint8(i) * 0x01010101;
        else if (itemsize === 2) out[i] = dv.getUint16(i * 2, true) * 0x00010001;
        else out[i] = dv.getUint32(i * 4, true);
    }
    return out;
}
