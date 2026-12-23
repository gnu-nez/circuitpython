// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/realpins/raw-repl.mjs — a client for a CircuitPython board's raw REPL, over any byte transport
// (js/realpins/webserial.mjs in a browser; a second simulated board in the tests).
//
//   enter():  Ctrl-C twice (stops a running program), Enter, Ctrl-A; the board answers
//             "raw REPL; CTRL-B to exit" and ">".
//   exec(code) -> { out, err }: the code, then Ctrl-D; the board answers "OK", the output, \x04, an
//             error (a traceback) or nothing, \x04, ">".  One at a time, in order.
//   exit():   Ctrl-B, back to the friendly REPL.
//
// The transport: { write(text), onData(fn(text)) }.  Lines may end \r\n (a board) or \n.

export class RawRepl {
    constructor(transport, { timeoutMs = 3000 } = {}) {
        this.t = transport;
        this.timeoutMs = timeoutMs;
        this.buf = '';
        this.waiters = [];
        this.queue = Promise.resolve();
        transport.onData((text) => { this.buf += text; this._wake(); });
    }

    _wake() { for (const w of this.waiters.splice(0)) w(); }

    /** Wait until test(buf) gives a result (not undefined), or time out. */
    _until(test, what) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`raw REPL: no ${what} in ${this.timeoutMs} ms (got ${JSON.stringify(this.buf.slice(-80))})`)), this.timeoutMs);
            const check = () => {
                const r = test(this.buf);
                if (r !== undefined) { clearTimeout(timer); resolve(r); } else this.waiters.push(check);
            };
            check();
        });
    }

    async enter() {
        this.buf = '';
        this.t.write('\r\x03\x03');
        await new Promise((r) => setTimeout(r, 200));
        this.t.write('\r\x01');
        await this._until((b) => { const i = b.indexOf('raw REPL; CTRL-B to exit'); const j = i < 0 ? -1 : b.indexOf('>', i); if (j >= 0) { this.buf = b.slice(j + 1); return true; } return undefined; }, 'raw REPL banner');
    }

    exec(code) {
        const run = async () => {
            this.t.write(code + '\x04');
            const r = await this._until((b) => {
                const ok = b.indexOf('OK');
                if (ok < 0) return undefined;
                const e1 = b.indexOf('\x04', ok + 2);
                if (e1 < 0) return undefined;
                const e2 = b.indexOf('\x04', e1 + 1);
                if (e2 < 0) return undefined;
                const p = b.indexOf('>', e2 + 1);
                if (p < 0) return undefined;
                this.buf = b.slice(p + 1);
                return { out: b.slice(ok + 2, e1).replace(/\r\n/g, '\n'), err: b.slice(e1 + 1, e2).replace(/\r\n/g, '\n') };
            }, 'reply');
            return r;
        };
        const p = this.queue.then(run, run);
        this.queue = p.catch(() => {});
        return p;
    }

    async exit() { this.t.write('\x02'); }
}
