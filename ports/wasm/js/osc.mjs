// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/osc.mjs — the escape sequences in a board's serial output that aren't text, "ESC ] ... ESC \": the status
// bar's title (CircuitPython's supervisor/shared/status_bar.c) and what a deep sleep waits for (port/port_step.c).
// The hosts leave them out of the console.  A sequence can come in two pieces: the output is drained at frames,
// and what doesn't fit the board's ring waits in its spill for a later drain (port/serial.c).  So the start of a
// sequence is held until its end comes.
//   const osc = new OscFilter();   const { text, sequences } = osc.feed(chunk);
//   text: the chunk without the sequences (and without what's held); sequences: the body of each one that ended.

const MAX_HELD = 512;   // longer than any title: past this, what looked like a start wasn't one, and it's shown

export class OscFilter {
    constructor() {
        this._held = '';
    }

    feed(chunk) {
        let s = this._held + chunk;
        this._held = '';
        let text = '';
        const sequences = [];
        for (;;) {
            const start = s.indexOf('\x1b]');
            if (start < 0) {
                // A lone ESC at the end may be a sequence's first character.
                if (s.endsWith('\x1b')) {
                    this._held = '\x1b';
                    s = s.slice(0, -1);
                }
                text += s;
                break;
            }
            text += s.slice(0, start);
            const end = s.indexOf('\x1b\\', start + 2);
            if (end < 0) {
                if (s.length - start > MAX_HELD) {
                    text += s.slice(start);
                } else {
                    this._held = s.slice(start);
                }
                break;
            }
            sequences.push(s.slice(start + 2, end));
            s = s.slice(end + 2);
        }
        return { text, sequences };
    }
}
