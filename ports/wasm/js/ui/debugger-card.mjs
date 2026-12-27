// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/debugger-card.mjs — board.html's Debugger card.  With ?debug and the
// board's debug build (make ... DEBUGGER=1 BUILD=build-<board>-debug), it has
// breakpoints (code.py lines, or lib/x.py:N), pause / continue / step over /
// in / out, where the program stopped (with the source line), the call stack,
// the stopped function's arguments, the globals, and an evaluate box.  The
// same debugger as the VS Code adapter's (js/debugger.mjs, port/debugger.c).

import { makeDebugger } from '../debugger.mjs';

const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Where the page loads a board's debug build from. */
export const debugBuildUrl = (entry) => `build-${entry.id === 'generic' ? 'browser' : entry.id}-debug/circuitpython.wasm`;

export function mountDebuggerCard({ board, entry, params, lower, code, debugMode, setStatus }) {
    // The debugger stops by suspending the whole WebAssembly stack (JSPI: port/debugger.c); a
    // browser without it runs the program but can't stop it.
    const jspi = typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function';
    // In the worker mode the debugger is the worker's (board.debug: the same calls, eval answered later).
    const dbg = !debugMode ? null : board.remote ? board.debug : makeDebugger(board._exports);
    const url = new URL(location.href);
    url.searchParams.set('debug', '');
    if (!dbg) {
        lower.append(html(`<div class="card"><h2>Debugger</h2>
          <p class="muted" style="margin:0">${debugMode ? `This board's debug build wasn't found (${esc(debugBuildUrl(entry))}).` : 'Breakpoints and stepping use the board\'s debug build.'}
          Build it with <code>make … DEBUGGER=1 BUILD=${esc(debugBuildUrl(entry).split('/')[0])}</code>${debugMode ? '' : `, then <a href="${esc(url.toString())}">open the page in debug mode</a>`}.</p></div>`));
        return null;
    }
    lower.append(html(`<div class="card" id="debuggerCard" style="grid-column:1/-1"><h2>Debugger</h2>
      <div class="row" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <label class="muted">Breakpoints <input id="dbgLines" placeholder="code.py lines, e.g. 5, 12 (or lib/x.py:8)" style="width:280px"></label>
      </div>
      <div class="row" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
        <button id="dbgPause">Pause</button><button id="dbgContinue" disabled>Continue</button>
        <button id="dbgOver" disabled>Step over</button><button id="dbgIn" disabled>Step in</button><button id="dbgOut" disabled>Step out</button>
      </div>
      <div id="dbgWhere" style="margin-top:8px">${jspi ? 'Not stopped' : '<b>This browser can\'t stop the program:</b> the debugger needs JSPI (WebAssembly JavaScript Promise Integration), in a current Chrome, Edge, Firefox or Safari. The program runs as usual.'}</div>
      <div id="dbgStack" class="muted" style="font-size:12px;margin-top:4px"></div>
      <div id="dbgVars" style="font-size:12px;margin-top:6px"></div>
      <div class="row" style="display:flex;gap:6px;margin-top:6px">
        <input id="dbgExpr" placeholder="Evaluate (while stopped): e.g. total * 2" style="flex:1"><button id="dbgEvalGo" disabled>Evaluate</button>
      </div>
      <pre id="dbgEvalOut" style="margin:6px 0 0;min-height:1em"></pre>
      <p class="muted" style="margin:6px 0 0;font-size:12px">Arguments and globals are shown; other local variables have no names in MicroPython's compiled code. A breakpoint inside code run from C (a generator, a key= function) stops at the next line back in ordinary code.</p>
    </div>`));
    const $ = (id) => document.getElementById(id);
    const breakpoints = () => $('dbgLines').value.split(/[,\s]+/).filter(Boolean).map((t) => {
        const m = /^(?:(.+):)?(\d+)$/.exec(t);
        return m ? { file: '/' + (m[1] || 'code.py').replace(/^\//, ''), line: Number(m[2]) } : null;
    }).filter(Boolean);
    const send = () => dbg.setBreakpoints(breakpoints());
    $('dbgLines').onchange = send;
    if (params.get('breakpoints')) { $('dbgLines').value = params.get('breakpoints'); }
    send();

    let shown = false, last = null;
    const buttons = (stopped) => {
        for (const id of ['dbgContinue', 'dbgOver', 'dbgIn', 'dbgOut', 'dbgEvalGo']) $(id).disabled = !stopped;
        $('dbgPause').disabled = stopped;
    };
    const table = (title, vars) => {
        const rows = Object.entries(vars || {});
        return `<div><b>${title}</b>${rows.length ? `<table style="border-collapse:collapse;margin:2px 0 6px">${rows.map(([k, v]) =>
            `<tr><td style="padding:1px 8px 1px 0;color:#555">${esc(k)}</td><td style="font-family:monospace">${esc(v)}</td></tr>`).join('')}</table>` : ' <span class="muted">none</span>'}</div>`;
    };
    const show = () => {
        const s = dbg.state();
        last = s;
        const top = s.frames?.[0];
        if (!top) return;
        const lines = top.file === '/code.py' ? code.value.split('\n') : null;
        const source = lines ? (lines[top.line - 1] || '').trim() : '';
        $('dbgWhere').innerHTML = `<b>Stopped</b> (${esc(s.reason)}) at ${esc(top.file.slice(1))} line ${top.line}, in ${esc(top.function)}${source ? `: <code>${esc(source)}</code>` : ''}`;
        $('dbgStack').textContent = 'Stack: ' + s.frames.map((f) => `${f.function} (${f.file.slice(1)}:${f.line})`).join(' ← ');
        $('dbgVars').innerHTML = table(`Arguments of ${esc(top.function)}`, top.args) + table('Globals', s.globals);
        setStatus(`Stopped at line ${top.line} (debugger)`);
    };
    const clear = () => {
        last = null;
        if (jspi) $('dbgWhere').textContent = 'Running';   // (without JSPI it keeps saying why it can't stop)
        $('dbgStack').textContent = '';
        $('dbgVars').innerHTML = '';
    };
    const resume = (how) => { clear(); shown = false; buttons(false); dbg.resume(how); setStatus('Running code.py'); };
    $('dbgPause').onclick = () => dbg.pause();
    $('dbgContinue').onclick = () => resume('continue');
    $('dbgOver').onclick = () => resume('over');
    $('dbgIn').onclick = () => resume('in');
    $('dbgOut').onclick = () => resume('out');
    const evaluate = async () => {
        if (!dbg.stopped()) return;
        const r = await dbg.eval($('dbgExpr').value);
        $('dbgEvalOut').textContent = r.error ? `error: ${r.error}` : r.result;
    };
    $('dbgEvalGo').onclick = evaluate;
    $('dbgExpr').onkeydown = (e) => { if (e.key === 'Enter') evaluate(); };
    buttons(false);
    setInterval(() => {
        const stopped = dbg.stopped();
        if (stopped && !shown) { shown = true; buttons(true); show(); }
        else if (!stopped && shown) { shown = false; buttons(false); clear(); }
    }, 100);

    return {
        /** Before a new run or a stop: let a stopped program go, and send the breakpoints again. */
        beforeRun() { if (dbg.stopped()) resume('continue'); send(); clear(); if (jspi) $('dbgWhere').textContent = 'Not stopped'; },
        api: { ...dbg, last: () => last },
    };
}
