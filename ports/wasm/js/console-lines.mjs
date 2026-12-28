// js/console-lines.mjs — the host's own lines in a board's console ("[net] stand-in GET ...", a part's
// announcement) kept out of the program's lines.  The program's output reaches the console when it's drained
// from the serial ring (at a frame, a pause); a host line is written when it happens, often in the middle of a
// program's call (its socket's request).  Written at once, it could land before output the program had already
// printed, or inside a line it was printing: "weather, no key: [net] lookup ...", its 401 lines later.  So a host
// line first drains what the program has printed, and if the program's line isn't finished, waits for its end:
// up to waitMs (a prompt's input() line doesn't end), then it goes on a line of its own.
//   const lines = new ConsoleLines(write, drain);   lines.write(text): every write to the console, the program's
//   and the host's; lines.host(text): a host line (ending in \n).

import { OscFilter } from './osc.mjs';

export class ConsoleLines {
    constructor(write, drain = null, waitMs = 300) {
        this._sink = write;
        this._drain = drain;
        this._waitMs = waitMs;
        this._mid = false;                  // the console's last line unfinished
        this._held = [];
        this._timer = null;
        this._osc = new OscFilter();        // (the status bar's title, which no line holds)
    }

    write(text) {
        if (!text) return;
        this._sink(text);
        const shown = this._osc.feed(text).text.replace(/\r/g, '');
        if (shown) this._mid = !shown.endsWith('\n');
        if (!this._mid && this._held.length) this._flush(false);
    }

    host(text) {
        try { this._drain?.(); } catch { /* a board that's gone: the line still goes */ }
        if (!this._mid) { this.write(text); return; }
        this._held.push(text);
        if (!this._timer) {
            this._timer = setTimeout(() => this._flush(true), this._waitMs);
            this._timer.unref?.();          // (Node: a held line keeps nothing running)
        }
    }

    _flush(late) {
        clearTimeout(this._timer);
        this._timer = null;
        const text = this._held.join('');
        this._held = [];
        if (text) this.write((late && this._mid ? '\n' : '') + text);
    }
}
