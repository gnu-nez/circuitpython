// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/debugger.mjs — the debugger of a debug build (make ... DEBUGGER=1;
// port/debugger.c), from its WebAssembly exports.  Used by the page
// (board.html's Debugger card), the headless simulator (sim.debug) and so the
// VS Code adapter (tools/dap).  Returns null for a build without it.
//
//   setBreakpoints([{ file: '/code.py', line: 5 }, ...])
//   resume('continue' | 'over' | 'in' | 'out'),  pause(),  stopped()
//   state()  -> { stopped, reason, frames: [{ file, line, function, args }], globals }
//   eval(expression) -> { result } | { error }

export function makeDebugger(ex) {
    if (!ex?.dbg_state) return null;
    const mem = () => ex.memory.buffer;
    const text = (n) => new TextDecoder().decode(new Uint8Array(mem(), ex.dbg_buf_addr(), n));
    // Strings go in through the port's JS-to-C input buffer.
    const call = (f, s) => {
        const bytes = new TextEncoder().encode(s);
        const at = ex.cp_input_buf_addr();
        new Uint8Array(mem(), at, bytes.length).set(bytes);
        return f(at, bytes.length);
    };
    return {
        setBreakpoints: (list) => call(ex.dbg_set_breakpoints, list.map((b) => `${b.file}:${b.line}`).join('\n')),
        resume: (how = 'continue') => ex.dbg_resume({ continue: 0, over: 1, in: 2, out: 3 }[how] ?? 0),
        pause: () => ex.dbg_pause(),
        stopped: () => ex.dbg_stopped() === 1,
        state: () => JSON.parse(text(ex.dbg_state())),
        eval: (expr) => JSON.parse(text(call(ex.dbg_eval, expr))),
    };
}
