// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/jspi.mjs — WebAssembly JavaScript Promise Integration (JSPI) for the
// port's frames: suspending the whole WebAssembly stack where the VM can't
// pause (port/vm_abort.c: Python called from C, such as a generator a for loop
// drives, __init__, a property or sorted(key=), when it sleeps or runs long).
//
// The port calls the import hw.suspend(ms) there.  With JSPI (Chrome and Edge
// 137+, Chromium 130 with its JSPI flag, Node 25+), that import is a
// WebAssembly.Suspending: it waits up to ms (a frame at most, so Ctrl-C and
// the budget are checked) while the host's own work goes on (onTick: the
// device models, the console, the page's view), and returns 1.  The frame
// export is wrapped with WebAssembly.promising, so the host awaits each frame.
// Only the frame loop's own calls may suspend: anything else (a host calling
// the plain export, for a quick frame) gets 0 at once, and the port busy-waits
// as it always has.  Without JSPI nothing changes.

/** Does this JavaScript engine have JSPI (the standard API)? */
export const JSPI = typeof WebAssembly !== 'undefined'
    && typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function';

const FRAME_MS = 16;

/**
 * @param {object} o
 *   onTick   () => void: the host's work while the stack is suspended (called
 *            once for each wait)
 *   enabled  false to keep the old behaviour even with JSPI
 * @returns {{ active: boolean, suspend: Function, wrapFrame: (raw: Function) => Function, suspensions: () => number, cancel: () => void }}
 */
export function suspender({ onTick = null, enabled = true } = {}) {
    const active = JSPI && enabled;
    let inFrame = false, count = 0, cancelled = false;
    const wait = async (ms) => {
        // While the frame is suspended it isn't running: a call into the instance meanwhile (the
        // host's work in onTick, the debugger's evaluate while a stop waits here) isn't a promising
        // call and can't suspend.  inFrame is set again only as the frame resumes.
        inFrame = false;
        try {
            await new Promise((r) => setTimeout(r, Math.max(0, Math.min(ms, FRAME_MS))));
            // This instance was replaced (a power cycle): end its suspended frame rather than let
            // it run on against the same device models.
            if (cancelled) throw new Error('the board was restarted');
            count++;
            try { onTick?.(); } catch { /* the host's work mustn't break the program */ }
            return 1;
        } finally {
            inFrame = true;
        }
    };
    return {
        active,
        // The import: suspends only inside a promising frame call; 0 otherwise.
        suspend: active ? new WebAssembly.Suspending((ms) => (inFrame ? wait(ms) : 0)) : () => 0,
        // Asked first (a plain import), since a Suspending import called outside a promising call
        // throws before it runs: 1 only while a frame is running inside its promising call (not
        // while it's suspended and the host calls in, as the debugger's evaluate does).
        canSuspend: () => (active && inFrame ? 1 : 0),
        // The frame export: awaited by the host's frame loop (a number without JSPI).
        wrapFrame: (raw) => {
            if (!active) return raw;
            const promising = WebAssembly.promising(raw);
            return (nowUs, budgetUs) => {
                inFrame = true;
                return promising(nowUs, budgetUs).finally(() => { inFrame = false; });
            };
        },
        suspensions: () => count,
        /** The instance is being replaced: a suspended frame ends (with an error) instead of resuming. */
        cancel: () => { cancelled = true; },
    };
}
