// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/ui/mcp-link.mjs — let an MCP server (mcp/server.mjs's attach_page) drive
// this page's board: board.html?mcp=PORT&mcptoken=TOKEN.
//
// The server listens on 127.0.0.1 only and gives the address with its token;
// the page opts in by being opened with them.  Commands arrive on an event
// stream (GET /page/events); answers, and what the console prints and the
// board's state, go back as POSTs (/page/reply, /page/push).  A card on the
// page says it's controlled, and disconnects on request.  Works in both modes
// (the worker's board answers the same calls).

export function connectMcp({ port, token, board, sim, entry, run, getCode, setCode, status, consoleListeners, cardArea }) {
    const base = `http://127.0.0.1:${port}/page`;
    const q = `token=${encodeURIComponent(token)}`;
    let pending = '';
    consoleListeners.push((text) => { pending += text; });
    const post = (what, body) => fetch(`${base}/${what}?${q}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `<h2>Controlled from MCP</h2><p class="muted" style="margin:0">An MCP client is driving this board (attach_page, 127.0.0.1:${port}).
        <button type="button" id="mcpDisconnect">Disconnect</button></p>`;
    cardArea?.prepend(card);

    const phase = () => {
        const s = board.state, text = status();
        if (/Deep sleep/.test(text)) return { phase: 'code', running: false, deepSleep: text.replace(/^Deep sleep — waiting for /, ''), repl: false };
        if (s === 'executing') return { phase: 'code', running: true, deepSleep: false, repl: false };
        if (s === 'suspended') return { phase: 'repl', running: false, deepSleep: false, repl: true };
        return { phase: 'idle', running: false, deepSleep: false, repl: false };
    };
    const buttons = () => Object.keys(sim.devices?.buttons || {}).concat(sim.devices?.button ? ['BOOT'] : []);
    const push = () => {
        const body = { console: pending, state: { board: entry.id, status: status(), ...phase(), buttons: buttons() } };
        pending = '';
        return post('push', body);
    };
    const pushTimer = setInterval(push, 200);

    // A screen as a PNG: the e-paper glass, a TFT, a LED matrix (whichever the board has).
    const screen = () => {
        const d = sim.devices || {};
        let width, height, rgb;
        if (d.panel?.landscape) {
            const g = d.panel.landscape(); width = g.width; height = g.height;
            const grays = [[0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]];
            rgb = (x, y) => grays[g.levels[y * width + x]];
        } else {
            const s = (d.display?.rgb && d.display) || (d.matrix?.rgb && d.matrix);
            if (!s) throw new Error('this board has no screen');
            width = s.width; height = s.height; rgb = (x, y) => s.rgb(x, y);
        }
        const c = document.createElement('canvas');
        c.width = width; c.height = height;
        const ctx = c.getContext('2d'), img = ctx.createImageData(width, height);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) img.data.set([...rgb(x, y), 255], (y * width + x) * 4);
        ctx.putImageData(img, 0, 0);
        return { png: c.toDataURL('image/png').split(',')[1], width, height };
    };

    const ops = {
        state: () => ({ board: entry.id, status: status(), ...phase(), buttons: buttons() }),
        writeFile: async ({ path, text, base64 }) => {
            const bytes = base64 != null ? Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)) : new TextEncoder().encode(text);
            if (await board.codeHasDrive?.()) throw new Error("CIRCUITPY is read-only to the computer: the board's boot.py gave it to its code (storage.remount(\"/\", readonly=False)), as on a real board; restart the board so boot.py leaves it to the computer.");
            board.writeFile(path, bytes);
            if (path === '/code.py' && text != null) setCode(text);     // the editor shows what will run
            return { written: bytes.length };
        },
        readFile: async ({ path }) => {
            const b = await board.readFile(path);
            if (b == null) throw new Error(`no such file: ${path}`);
            let s = ''; for (const x of b) s += String.fromCharCode(x);
            return { base64: btoa(s) };
        },
        listFiles: async () => (await board.listFiles()).map((f) => ({ path: f.path, size: f.size })),
        run: ({ path }) => {
            if (path === '/code.py') { run(); return { running: path }; }   // the page's own Run (demo files, speed, the editor's code)
            board.execFile(path); return { running: path };
        },
        exec: ({ code }) => {
            board.writeFile('/.mcp-exec.py', new TextEncoder().encode(code));
            board.execFile('/.mcp-exec.py'); return { running: 'exec' };
        },
        stop: () => { board.ctrlC(); return { stopped: true }; },
        sendLine: ({ line }) => { board.sendLine(line); return { sent: line }; },
        button: ({ name, down }) => {
            const b = sim.devices?.buttons?.[name] ?? (name === 'BOOT' ? sim.devices?.button : null);
            if (!b) throw new Error(`no button ${name} on this board`);
            if (down) b.press(); else b.release();
            return { [name]: down ? 'pressed' : 'released' };
        },
        screen,
        code: () => ({ text: getCode() }),
    };

    const events = new EventSource(`${base}/events?${q}`);
    events.onmessage = async (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        try {
            if (!ops[m.op]) throw new Error(`unknown operation ${m.op}`);
            const result = await ops[m.op](m.args || {});
            await push();                                     // the console so far, before the answer
            post('reply', { id: m.id, ok: true, result });
        } catch (err) {
            post('reply', { id: m.id, ok: false, error: String(err?.message || err) });
        }
    };
    const disconnect = () => { events.close(); clearInterval(pushTimer); post('push', { detached: true }); card.remove(); };
    card.querySelector('#mcpDisconnect').onclick = disconnect;
    push();
    return { disconnect };
}
