// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/analyzer/directives.mjs — the logic analyzer's directives, written as comments in code.py
// (or boot.py), so the program runs unchanged on a board:
//
//   # logic: ch1 = SDA          a probe on a pin (its board name, GPIOn, or off)
//   # logic: start              start recording here     # logic: stop    stop here
//   # logic: mark reading BME280   a labelled marker here (with its line)
//   # logic: clear              forget what was recorded
//   # logic: trigger = i2c 0x77    (or rise ch1, fall ch2, none)
//   # logic: filter = 0x77      (or i2c 0x77 read reg 0x28, spi cs D8, uart TX, none)
//   # logic: span = 5 ms        the view's width
//
// The same as #LOGIC_START, #LOGIC_STOP, #LOGIC_CLEAR, #LOGIC_MARK=..., #LOGIC_CH1_ADD=GPIO4,
// #LOGIC_CH1_REMOVE, #LOGIC_TRIGGER=..., #LOGIC_FILTER=..., #LOGIC_SPAN=....
//
// The VM never sees comments, so before code.py is compiled (supervisor/compile.c: hw.source_filter)
// each directive becomes a call on the same line, which the port defines for that module only:
//   on its own line            __logic__("23|start|")  at the indentation of the statement it
//                              comes before (it acts there, in the program's flow)
//   after a statement          x = sensor.read(); __logic__("23|stop|")  (after the statement)
// Line numbers, tracebacks and the file on the drive stay as they were.  Where a call can't go (after
// a block's ':', inside brackets), the directive is left as a comment and a warning says so.

const COMMANDS = new Set(['start', 'stop', 'clear', 'mark', 'ch', 'trigger', 'filter', 'span']);

/**
 * A comment's directive: { cmd, arg, ch? } or null.  `#` and spaces before it included or not.
 * @param {string} comment  e.g. "# logic: ch1 = SDA", "#LOGIC_CH1_ADD=GPIO4"
 */
export function parseDirective(comment) {
    const text = comment.replace(/^#\s*/, '');
    let m = /^logic\s*:\s*(.*)$/i.exec(text);
    if (m) {
        const body = m[1].trim();
        let c = /^ch([1-4])\s*(?:=\s*(.*))?$/i.exec(body);
        if (c) return { cmd: 'ch', ch: Number(c[1]), arg: (c[2] ?? '').trim() || 'off' };
        c = /^(\w+)\s*(?:=\s*|\s+)?(.*)$/.exec(body);
        if (!c) return { cmd: '?', arg: body };
        const cmd = c[1].toLowerCase();
        return COMMANDS.has(cmd) ? { cmd, arg: unquote(c[2].trim()) } : { cmd: '?', arg: body };
    }
    m = /^LOGIC_([A-Z0-9_]+)\s*(?:=\s*(.*))?$/i.exec(text);
    if (!m) return null;
    const key = m[1].toUpperCase(), arg = unquote((m[2] ?? '').trim());
    let c = /^CH([1-4])_(ADD|REMOVE|SET)?$/.exec(key);
    if (c) return { cmd: 'ch', ch: Number(c[1]), arg: c[2] === 'REMOVE' ? 'off' : arg || 'off' };
    const cmd = key.toLowerCase();
    return COMMANDS.has(cmd) ? { cmd, arg } : { cmd: '?', arg: text };
}
const unquote = (s) => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s);

/** A __logic__ (or _logic.at) call's text back into its directive: { line, path?, cmd, ch?, arg }. */
export function decodeCall(text) {
    const [where, cmd, ...rest] = text.split('|');
    const arg = rest.join('|');
    const at = where.lastIndexOf(':');
    const out = at > 0 ? { line: Number(where.slice(at + 1)), path: where.slice(0, at), cmd } : { line: Number(where), cmd };
    if (cmd.startsWith('ch')) { out.cmd = 'ch'; out.ch = Number(cmd.slice(2)); }
    out.arg = arg;
    return out;
}
// The program's own files (code.py, boot.py, main.py) call __logic__, which the port puts in their
// globals; any other module (imported: lib/sensor.py) calls the port's _logic module, and says which
// file it is ("lib/sensor.py:23|start|").
const MAIN_FILE = /^\/?(code|main|boot)\.(py|txt)$/;
const callText = (line, d, path = 'code.py') => JSON.stringify(`${MAIN_FILE.test(path) ? '' : `${path.replace(/^\/+/, '')}:`}${line}|${d.cmd === 'ch' ? `ch${d.ch}` : d.cmd}|${d.arg ?? ''}`);
const callFn = (path = 'code.py') => (MAIN_FILE.test(path) ? '__logic__' : '__import__("_logic").at');

// Python's lines, with where each comment is, whether code comes before it, and whether brackets
// are still open there: a small tokenizer (strings, including triple-quoted and prefixed, aren't
// comments).
function scan(src) {
    const comments = [], continued = new Set();   // lines that continue a statement (in brackets or a string)
    let i = 0, line = 1, depth = 0, codeOnLine = false;
    const n = src.length;
    while (i < n) {
        const ch = src[i];
        if (ch === '\n') { line++; i++; codeOnLine = false; if (depth > 0 || src[i - 2] === '\\') continued.add(line); continue; }
        if (ch === '#') {
            let j = src.indexOf('\n', i);
            if (j < 0) j = n;
            comments.push({ line, start: i, end: j, text: src.slice(i, j), codeBefore: codeOnLine, depth });
            i = j;
            continue;
        }
        const str = /^([rRbBuUfF]{0,2})("""|'''|"|')/.exec(src.slice(i, i + 5));
        if (str && (str[1] === '' || !/\w/.test(src[i - 1] || ''))) {
            const q = str[2];
            let j = i + str[0].length;
            while (j < n) {
                if (src[j] === '\\') { j += 2; continue; }
                if (src.startsWith(q, j)) { j += q.length; break; }
                if (src[j] === '\n') { if (q.length === 1) break; line++; continued.add(line); }
                j++;
            }
            i = j;
            codeOnLine = true;
            continue;
        }
        if ('([{'.includes(ch)) depth++;
        else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
        if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\\') codeOnLine = true;
        i++;
    }
    return { comments, continued };
}

/**
 * The source with its directives as __logic__ calls, the directives found, and warnings for
 * the ones that couldn't be placed.  `changed` is false when there were none.
 * @param {string} src
 * @returns {{ source: string, changed: boolean, directives: object[], warnings: string[] }}
 */
export function transformDirectives(src, path = 'code.py') {
    if (!/#\s*(logic\s*:|LOGIC_)/i.test(src)) return { source: src, changed: false, directives: [], warnings: [] };
    const lines = src.split('\n');
    const name = path.replace(/^\/+/, '');
    const isCode = (s) => s.trim() !== '' && !s.trim().startsWith('#');
    const indentOf = (s) => /^[ \t]*/.exec(s)[0];
    const directives = [], warnings = [];
    const edits = [];                 // [line index, new line text]
    const { comments, continued } = scan(src);
    const starts = (k) => isCode(lines[k]) && !continued.has(k + 1);   // a statement starts on line index k
    for (const c of comments) {
        const d = parseDirective(c.text);
        if (!d) continue;
        const where = `${name}:${c.line}`;
        if (d.cmd === '?') { warnings.push(`${where}: not a logic directive: ${c.text.trim()}`); continue; }
        if (c.depth > 0) { warnings.push(`${where}: a directive inside brackets can't run there; put it on its own line`); continue; }
        const idx = c.line - 1, text = lines[idx];
        const col = c.start - (src.lastIndexOf('\n', c.start - 1) + 1);
        if (c.codeBefore) {
            const code = text.slice(0, col).replace(/\s+$/, '');
            if (code.endsWith(':')) { warnings.push(`${where}: a directive after a block's ':' can't run there; put it on its own line inside the block`); continue; }
            edits.push([idx, `${code}; ${callFn(path)}(${callText(c.line, d, path)})`]);
        } else {
            // Its own line: its own indentation where a statement there is valid Python (a level of
            // the blocks open at that point, not inside one just opened by ':', and deeper than an
            // else/elif/except/finally that follows); otherwise the statement's after it (or,
            // before such a continuation or at the end, the one's before it).
            let next = idx + 1;
            while (next < lines.length && !starts(next)) next++;
            let prev = idx - 1;
            while (prev >= 0 && !starts(prev)) prev--;
            const nextLine = next < lines.length ? lines[next] : null;
            const cont = nextLine !== null && /^\s*(else|elif|except|finally)\b/.test(nextLine);
            const opens = prev >= 0 && lines[prev].replace(/#.*$/, '').trimEnd().endsWith(':');
            const levels = [0];       // the indentations of the blocks open after line `prev`
            for (let k = 0; k <= prev; k++) {
                if (!starts(k)) continue;
                const w = indentOf(lines[k]).length;
                while (levels.length && levels[levels.length - 1] > w) levels.pop();
                if (levels[levels.length - 1] < w) levels.push(w);
            }
            const own = indentOf(text), N = nextLine === null ? null : indentOf(nextLine).length;
            const ownValid = !opens && levels.includes(own.length) && (N === null || own.length >= N) && (!cont || own.length > N);
            let indent;
            if (ownValid) indent = own;
            else if (nextLine !== null && !cont) indent = indentOf(nextLine);
            else if (prev >= 0 && !opens) indent = indentOf(lines[prev]);
            else indent = '';
            edits.push([idx, `${indent}${callFn(path)}(${callText(c.line, d, path)})`]);
        }
        directives.push({ line: c.line, ...d });
    }
    for (const [idx, t] of edits) lines[idx] = t;
    return { source: lines.join('\n'), changed: edits.length > 0, directives, warnings };
}

/** A pin's name in a directive ("SDA", "board.SDA", "GPIO4", "GP4", "4") to a GPIO, by the board's names. */
export function resolvePinName(name, pins) {
    const s = String(name).trim().replace(/^board\./i, '');
    const m = /^(?:GPIO)?(\d+)$/i.exec(s);
    if (m) return Number(m[1]);
    const up = s.toUpperCase();
    for (const p of pins) {
        // Names as the analyzer lists them: "SDA · GPIO33", "BUTTON_A · D15 · GPIO15"
        if (p.name.toUpperCase().split(/\s*·\s*/).includes(up)) return p.pin;
    }
    return null;
}

/** "0x19", "25", "i2c 0x19 read reg 0x28", "spi cs 8", "uart 4", "none" to a filter (or null). */
export function parseFilter(text, resolvePin = (s) => resolvePinName(s, [])) {
    const t = text.trim().toLowerCase();
    if (!t || t === 'none' || t === 'off') return null;
    let m = /^(?:i2c\s+)?(0x[0-9a-f]+|\d+)(?:\s+(read|write|r|w))?(?:\s+reg(?:ister)?\s+(0x[0-9a-f]+|\d+))?$/.exec(t);
    if (m) return { kind: 'i2c', address: Number(m[1]), rw: m[2] ? m[2][0] : null, register: m[3] !== undefined ? Number(m[3]) : null };
    m = /^spi\s+(?:cs\s+)?(.+)$/.exec(t);
    if (m) { const cs = resolvePin(m[1]); return cs === null ? undefined : { kind: 'spi', cs }; }
    m = /^uart\s+(.+)$/.exec(t);
    if (m) { const pin = resolvePin(m[1]); return pin === null ? undefined : { kind: 'uart', pin }; }
    return undefined;   // not understood
}

/** "5 ms", "200us", "1 s", "5" (ms) to milliseconds, or null. */
export function parseSpan(text) {
    const m = /^\s*([\d.]+)\s*(ms|us|µs|s)?\s*$/i.exec(text);
    if (!m) return null;
    const v = Number(m[1]), u = (m[2] || 'ms').toLowerCase();
    return u === 's' ? v * 1000 : u === 'ms' ? v : v / 1000;
}

/**
 * The recorder's part of a directive, where the recorder is (the worker, the page, MCP), when the
 * program reaches it: start (a new recording, unless one is running), stop, clear, mark.  The rest
 * (probes, trigger, filter, span, warnings) is for the window.
 */
export function applyToRecorder(d, recorder) {
    if (!recorder) return;
    if (d.cmd === 'start') { if (!recorder.running) recorder.start(); }
    else if (d.cmd === 'stop') recorder.stop();
    else if (d.cmd === 'clear') recorder.clear();
    else if (d.cmd === 'mark') recorder.mark(d.arg, d.line, d.path ?? null);
}
