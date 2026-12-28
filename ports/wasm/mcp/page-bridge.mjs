// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// mcp/page-bridge.mjs — attach MCP to a board running on a browser page
// (attach_page), so the tools drive the page the person is looking at.
//
// A small HTTP server on 127.0.0.1 (no other host can connect) with a random
// token: the page, opened with ?mcp=PORT&mcptoken=TOKEN (js/ui/mcp-link.mjs),
// takes commands from an event stream (GET /page/events) and posts its
// answers, its console output and its state (/page/reply, /page/push).
// PageBoard gives the MCP tools what they use of a Simulator: the console,
// state(), waitFor(), running files and snippets, files on the drive, Ctrl-C,
// a line for input(), buttons and the screen.

import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { OscFilter } from '../js/osc.mjs';

export class PageBridge {
    constructor() {
        this.token = randomBytes(12).toString('hex');
        this.pages = new Map();          // name -> PageBoard
        this.server = null;
        this.port = 0;
    }

    async start(port = 0) {
        if (this.server) return this.port;
        this.server = createServer((req, res) => this._handle(req, res));
        await new Promise((resolve, reject) => { this.server.once('error', reject); this.server.listen(port, '127.0.0.1', resolve); });
        this.port = this.server.address().port;
        return this.port;
    }

    /** A PageBoard for `name`, connected once its page opens the link. */
    board(name, boardId) {
        let p = this.pages.get(name);
        if (!p) { p = new PageBoard(name, boardId, this); this.pages.set(name, p); }
        return p;
    }

    url(baseUrl, name, boardId) {
        const u = new URL(baseUrl);
        if (boardId) u.searchParams.set('board', boardId);
        u.searchParams.set('mcp', String(this.port));
        u.searchParams.set('mcptoken', `${this.token}.${name}`);
        return u.toString();
    }

    close() { for (const p of this.pages.values()) p._end(); this.server?.close(); this.server = null; }

    _handle(req, res) {
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type',
            'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-private-network': 'true' };
        if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
        const url = new URL(req.url, 'http://127.0.0.1');
        const [tok, name] = (url.searchParams.get('token') || '').split('.');
        const page = tok === this.token ? this.pages.get(name) : null;
        if (!page) { res.writeHead(403, cors); res.end('bad token'); return; }
        if (req.method === 'GET' && url.pathname === '/page/events') {
            res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
            res.write(': connected\n\n');
            page._connect(res);
            req.on('close', () => page._disconnect(res));
            return;
        }
        if (req.method === 'POST' && (url.pathname === '/page/reply' || url.pathname === '/page/push')) {
            const chunks = [];
            req.on('data', (c) => chunks.push(c));
            req.on('end', () => {
                let body = null;
                try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { /* ignored */ }
                if (body) (url.pathname === '/page/reply' ? page._reply(body) : page._push(body));
                res.writeHead(204, cors); res.end();
            });
            return;
        }
        res.writeHead(404, cors); res.end();
    }
}

export class PageBoard {
    constructor(name, board, bridge) {
        this.name = name;
        this.board = board || 'page';
        this.isPage = true;
        this.log = '';
        this._osc = new OscFilter();        // (the escape sequences that aren't text, even in two pieces)
        this._readPos = 0;
        this._state = { phase: 'unknown', running: false, deepSleep: false, repl: false, buttons: [] };
        this._stream = null;
        this._next = 1;
        this._waiting = new Map();
        this.connected = false;
        this.started = performance.now();
        this._bridge = bridge;
        this.speed = { mode: 'the page\'s' };
        this.power = 'the page\'s';
    }

    // ── the link ──
    _connect(res) { this._stream = res; this.connected = true; }
    _disconnect(res) { if (this._stream === res) { this._stream = null; this.connected = false; } }
    _end() { this._stream?.end(); this._stream = null; this.connected = false; }
    _push(body) {
        if (body.detached) { this.connected = false; return; }
        if (body.console) this.log += this._osc.feed(String(body.console)).text.replace(/\r/g, '');
        if (body.state) { this._state = body.state; if (body.state.board) this.board = body.state.board; }
    }
    _reply({ id, ok, result, error }) {
        const w = this._waiting.get(id);
        if (!w) return;
        this._waiting.delete(id);
        if (ok) w.resolve(result); else w.reject(new Error(error));
    }
    /** Send a command to the page and wait for its answer. */
    call(op, args = {}, timeoutMs = 15000) {
        if (!this._stream) return Promise.reject(new Error(`the page for ${this.name} isn't connected: open the attach_page address in a browser`));
        const id = this._next++;
        this._stream.write(`data: ${JSON.stringify({ id, op, args })}\n\n`);
        return new Promise((resolve, reject) => {
            const t = setTimeout(() => { this._waiting.delete(id); reject(new Error(`the page didn't answer ${op}`)); }, timeoutMs);
            this._waiting.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
        });
    }
    /** Wait until the page has connected. */
    async waitConnected(timeoutMs) {
        const end = performance.now() + timeoutMs;
        while (!this.connected && performance.now() < end) await new Promise((r) => setTimeout(r, 50));
        return this.connected;
    }

    // ── what the MCP tools use of a Simulator ──
    state() {
        const s = this._state;
        return { board: this.board, page: true, connected: this.connected, status: s.status, phase: s.phase, running: s.running,
            deepSleep: s.deepSleep, repl: s.repl, uptimeS: Math.round((performance.now() - this.started) / 100) / 10 };
    }
    readConsole({ all = false } = {}) {
        const text = all ? this.log : this.log.slice(this._readPos);
        this._readPos = this.log.length;
        return text;
    }
    async waitFor({ timeoutMs = 5000, pattern = null, from = this.log.length, until = null, minMs = 0 } = {}) {
        const end = performance.now() + timeoutMs;
        if (minMs) await new Promise((r) => setTimeout(r, minMs));
        while (performance.now() < end) {
            if (pattern && pattern.test(this.log.slice(from))) return true;
            if (until && until()) return true;
            await new Promise((r) => setTimeout(r, 25));
        }
        return false;
    }
    runFile(path = '/code.py') {
        this._state = { ...this._state, phase: 'code', running: true };    // until the page says otherwise
        this.call('run', { path }).catch(() => {});
    }
    async execString(code) {
        this._state = { ...this._state, phase: 'code', running: true };
        await this.call('exec', { code });
    }
    cleanUpExec() {}
    interrupt() { this.call('stop').catch(() => {}); }
    async writeDriveFile(path, content) {
        const p = '/' + String(path).replace(/^\/+/, '');
        const args = typeof content === 'string' ? { path: p, text: content } : { path: p, base64: Buffer.from(content).toString('base64') };
        await this.call('writeFile', args);
    }
    async readDriveFile(path) {
        const r = await this.call('readFile', { path: '/' + String(path).replace(/^\/+/, '') });
        return Buffer.from(r.base64, 'base64');
    }
    listFiles() { return this.call('listFiles'); }
    sendLine(line) { this.call('sendLine', { line }).catch(() => {}); }
    screen() { return this.call('screen'); }
    get devices() {
        const self = this;
        const button = (name) => ({
            pressed: false,
            press() { this.pressed = true; self.call('button', { name, down: true }).catch(() => {}); },
            release() { this.pressed = false; self.call('button', { name, down: false }).catch(() => {}); },
        });
        if (!this._buttons) this._buttons = {};
        for (const n of this._state.buttons || []) if (!this._buttons[n]) this._buttons[n] = button(n);
        const { BOOT, ...buttons } = this._buttons;
        return { buttons, button: BOOT || null };
    }
    sleepReport() { return null; }
    close() { this._end(); this._bridge.pages.delete(this.name); }
}
