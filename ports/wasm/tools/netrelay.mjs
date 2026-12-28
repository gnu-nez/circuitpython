#!/usr/bin/env node
// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// tools/netrelay.mjs — the local helper that gives the simulator's browser
// page real network access.  A browser can't open TCP or
// UDP connections, so the page's network bridge sends them here over a
// WebSocket, and this opens them with Node (DNS, TCP, TLS with certificate
// checks, UDP).
//
//   node tools/netrelay.mjs [--port 8765] [--token SECRET] [--allow=a.com,*.b.com] [--deny=...] [--forward=8080[:80],...]
//
// It listens on 127.0.0.1 only, needs the token (printed at start; give it to
// the page), and applies the same rules as the bridge (allow/deny lists;
// private and loopback addresses refused unless allowed explicitly), so a web
// page can't use it to reach your own network.  Every connection is logged.
// No dependencies: the WebSocket server is the small one below.
//
// --forward=HOSTPORT[:BOARDPORT] (BOARDPORT 80 if left out; several, comma-separated): a port on this computer
// (127.0.0.1 only) whose connections go to the page's board, to the port it listens on, as a browser on the board's
// Wi-Fi network would reach it: the web workflow's pages, file API and serial websocket in a real browser
// (http://127.0.0.1:HOSTPORT/), or a program's own server.  They go to the page that connected last.
//
// Protocol: text frames are JSON control messages, binary frames are data
// ([4-byte handle][bytes]).  Page -> relay: {op:'resolve', id, host},
// {op:'open', id, kind, host, port, tls, servername}, {op:'close', id}.
// Relay -> page: {op:'resolved', id, addrs} | {op:'resolve_failed', id, code},
// {op:'opened', id, remote}, {op:'failed', id, code}, {op:'closed', id}.
// A forwarded connection: relay -> page {op:'incoming', id, port, from} (ids from 0x80000000 up), then data both
// ways and a close from either side ({op:'close', id} from the page, {op:'closed', id} from the relay).  The relay
// tells a page its forwards as it connects: {op:'hello', forwards: [{host, board}]}.

import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Policy, nodeBackend, isPrivateAddress } from '../js/net/bridge.mjs';

export async function startRelay({ port = 8765, token = crypto.randomBytes(12).toString('hex'), allow = [], deny = [], forward = [], log = console.log } = {}) {
    const policy = new Policy({ allow, deny });
    const backend = await nodeBackend();
    let latest = null;                  // the page that connected last: forwarded connections go to it
    const forwards = [];                // [{host, board}] (filled once the relay listens)
    const server = http.createServer((req, res) => { res.writeHead(426); res.end('WebSocket only\n'); });
    server.on('upgrade', (req, socket) => {
        const url = new URL(req.url, 'http://x');
        if (url.searchParams.get('token') !== token) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); log('[relay] refused a page with the wrong token'); return; }
        const key = req.headers['sec-websocket-key'];
        const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        const s = session(socket, policy, backend, log, forwards);
        latest = s;
        socket.on('close', () => { if (latest === s) latest = null; });
    });
    await new Promise((r) => server.listen(port, '127.0.0.1', r));
    const actualPort = server.address().port;
    log(`[relay] listening on ws://127.0.0.1:${actualPort}/?token=${token}`);
    // The forwards: each connection to the page that connected last, refused while no page is connected.
    const listeners = [];
    for (const f of forward) {
        const l = net.createServer((sock) => {
            if (!latest) { log(`[relay] port ${f.host}: no page connected, refused`); sock.destroy(); return; }
            latest.incoming(sock, f.board);
        });
        await new Promise((resolve, reject) => { l.once('error', reject); l.listen(f.host, '127.0.0.1', () => { l.off('error', reject); resolve(); }); });
        const host = l.address().port;
        forwards.push({ host, board: f.board });
        listeners.push(l);
        log(`[relay] http://127.0.0.1:${host}/ goes to the page's board, port ${f.board}`);
    }
    return { port: actualPort, token, url: `ws://127.0.0.1:${actualPort}/?token=${token}`, forwards,
        close: () => { server.close(); for (const l of listeners) l.close(); } };
}

function session(socket, policy, backend, log, forwards = []) {
    const conns = new Map();
    let buf = Buffer.alloc(0);
    const sendFrame = (opcode, payload) => {
        const len = payload.length;
        const head = len < 126 ? Buffer.from([0x80 | opcode, len])
            : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255])
                : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b; })()]);
        socket.write(Buffer.concat([head, payload]));
    };
    const json = (o) => sendFrame(1, Buffer.from(JSON.stringify(o)));
    const data = (id, bytes) => { const h = Buffer.alloc(4); h.writeUInt32BE(id); sendFrame(2, Buffer.concat([h, Buffer.from(bytes)])); };

    async function control(m) {
        if (m.op === 'resolve') {
            const why = isPrivateAddress(m.host) ? null : policy.blocked(m.host, null);
            if (why) { log(`[relay] lookup ${m.host}: blocked (${why})`); json({ op: 'resolve_failed', id: m.id, code: 'EACCES' }); return; }
            backend.resolve(m.host).then((addrs) => json({ op: 'resolved', id: m.id, addrs }),
                (e) => json({ op: 'resolve_failed', id: m.id, code: e.code || 'ENOTFOUND' }));
        } else if (m.op === 'open') {
            const name = m.servername || m.host;
            const why = policy.blocked(name, m.port);
            if (why) { log(`[relay] ${name}:${m.port}: blocked (${why})`); json({ op: 'failed', id: m.id, code: 'EACCES' }); return; }
            log(`[relay] ${m.kind} ${name}:${m.port}${m.tls ? ' (TLS)' : ''}`);
            const conn = await backend.open(m, {
                opened: (remote) => {
                    if (remote && isPrivateAddress(remote) && policy.blocked(remote, m.port)) {
                        log(`[relay] ${name}: ${remote} is a private address, refused`); conns.get(m.id)?.close(); json({ op: 'failed', id: m.id, code: 'EACCES' }); return;
                    }
                    json({ op: 'opened', id: m.id, remote });
                },
                data: (bytes) => data(m.id, bytes),
                closed: () => json({ op: 'closed', id: m.id }),
                failed: (code) => json({ op: 'failed', id: m.id, code }),
            });
            conns.set(m.id, conn);
        } else if (m.op === 'close') {
            conns.get(m.id)?.close(); conns.delete(m.id);
        }
    }

    socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
            const opcode = buf[0] & 15, masked = buf[1] & 128;
            let len = buf[1] & 127, off = 2;
            if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
            else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
            const maskOff = off; if (masked) off += 4;
            if (buf.length < off + len) return;
            const payload = Buffer.from(buf.subarray(off, off + len));
            if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[maskOff + (i & 3)];
            buf = buf.subarray(off + len);
            if (opcode === 8) { for (const c of conns.values()) c?.close(); socket.end(); return; }
            if (opcode === 9) { sendFrame(10, payload); continue; }
            if (opcode === 1) control(JSON.parse(payload.toString())).catch((e) => log(`[relay] ${e.message}`));
            else if (opcode === 2 && payload.length >= 4) conns.get(payload.readUInt32BE(0))?.write(payload.subarray(4));
        }
    });
    socket.on('close', () => { for (const c of conns.values()) c?.close(); });
    socket.on('error', () => {});
    json({ op: 'hello', forwards });

    // A connection to a forwarded port: to the page's board (its bridge's visit()), data both ways.
    let nextIn = 0x80000000;
    return {
        incoming(sock, boardPort) {
            const id = nextIn++;
            sock.setNoDelay(true);
            conns.set(id, { write: (b) => { if (!sock.destroyed) sock.write(b); }, close: () => { if (!sock.destroyed) sock.end(); } });
            json({ op: 'incoming', id, port: boardPort, from: '192.168.4.20' });
            sock.on('data', (d) => data(id, d));
            const gone = () => { if (conns.delete(id)) json({ op: 'closed', id }); };
            sock.on('end', gone);
            sock.on('close', gone);
            sock.on('error', () => {});
        },
    };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const arg = (n) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); if (a) return a.split('=').slice(1).join('=');
        const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
    const listOf = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
    const forward = listOf(arg('forward')).map((f) => { const [host, board] = f.split(':'); return { host: Number(host), board: Number(board || 80) }; });
    await startRelay({ port: Number(arg('port') || 8765), token: arg('token'), allow: listOf(arg('allow')), deny: listOf(arg('deny')), forward });
}
