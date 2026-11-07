// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/boards/generic.mjs — the generic WASM board's part of board.html:
// its framebuffer display (drawn by the CircuitPython host into the canvas
// the page passed to CircuitPython.create), and no built-in parts.

export function mount({ canvas, boardArea }) {
    const wrap = document.createElement('div');
    wrap.id = 'boardWrap';
    canvas.id = 'display-canvas';
    canvas.className = 'generic-display';
    wrap.appendChild(canvas);
    boardArea.appendChild(wrap);
    return {
        update() {},
        key() { return false; },
        state: () => ({}),
        api: {},
        help: 'The generic board has no built-in parts: wire devices in code with board pins and busio.',
    };
}
