// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/net/relay-client.mjs — the network bridge's backend that goes through
// the local relay (tools/netrelay.mjs) over one WebSocket: real DNS, TCP,
// TLS and UDP from a browser page.  Works wherever WebSocket exists (browsers,
// Node 22+).

export function relayBackend(url) {
    let ws = null, ready = null, next = 1, bridge = null;
    const waiting = new Map(), conns = new Map();
    const write = (id, bytes) => { const out = new Uint8Array(4 + bytes.length); new DataView(out.buffer).setUint32(0, id); out.set(bytes, 4); ws.send(out); };
    const connect = () => {
        if (ready) return ready;
        ready = new Promise((resolve, reject) => {
            ws = new WebSocket(url);
            ws.binaryType = 'arraybuffer';
            ws.onopen = () => resolve();
            ws.onerror = () => { ready = null; reject(Object.assign(new Error('relay not reachable'), { code: 'EHOSTUNREACH' })); };
            ws.onclose = () => { ready = null; for (const ev of conns.values()) ev.closed(); conns.clear(); };
            ws.onmessage = (e) => {
                if (typeof e.data === 'string') {
                    const m = JSON.parse(e.data);
                    if (m.op === 'resolved') waiting.get(m.id)?.resolve(m.addrs);
                    else if (m.op === 'resolve_failed') waiting.get(m.id)?.reject(Object.assign(new Error(m.code), { code: m.code }));
                    else if (m.op === 'opened') conns.get(m.id)?.opened(m.remote);
                    else if (m.op === 'failed') { conns.get(m.id)?.failed(m.code); conns.delete(m.id); }
                    else if (m.op === 'closed') { conns.get(m.id)?.closed(); conns.delete(m.id); }
                    else if (m.op === 'hello') {
                        backend.forwards = m.forwards || [];
                        for (const f of backend.forwards) bridge?.log(`http://127.0.0.1:${f.host}/ on this computer goes to the board's port ${f.board} (the relay's --forward)`);
                    }
                    else if (m.op === 'incoming') {
                        // A browser's connection to one of the relay's forwarded ports: to the board's port, as a
                        // visitor on its network (refused, closed at once, if nothing listens there).
                        const v = bridge?.visit(m.port, { from: m.from, onData: (b) => { if (ws?.readyState === 1) write(m.id, b); },
                            onClose: () => { if (conns.delete(m.id) && ws?.readyState === 1) ws.send(JSON.stringify({ op: 'close', id: m.id })); } });
                        if (!v) ws.send(JSON.stringify({ op: 'close', id: m.id }));
                        else conns.set(m.id, { data: (b) => v.send(b.slice()), closed: () => v.close(), opened() {}, failed() {} });
                    }
                    waiting.delete(m.id);
                } else {
                    const view = new DataView(e.data);
                    conns.get(view.getUint32(0))?.data(new Uint8Array(e.data, 4));
                }
            };
        });
        return ready;
    };
    const backend = {
        name: 'relay',
        url,
        forwards: [],               // the relay's forwarded ports ({host, board}), told as it connects
        // The bridge this backend serves: connected at once, so the relay's forwarded ports reach the board before
        // it goes online itself.
        attach(b) { bridge = b; connect().catch(() => {}); },
        resolve: async (host) => {
            await connect();
            const id = next++;
            return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ op: 'resolve', id, host })); });
        },
        open: async (req, ev) => {
            try { await connect(); } catch { ev.failed('EHOSTUNREACH'); return null; }
            const id = next++;
            conns.set(id, ev);
            ws.send(JSON.stringify({ op: 'open', id, kind: req.kind, host: req.host, port: req.port, tls: req.tls, servername: req.serverName }));
            return {
                write: (bytes) => write(id, bytes),
                close: () => { if (ws?.readyState === 1) ws.send(JSON.stringify({ op: 'close', id })); conns.delete(id); },
            };
        },
    };
    return backend;
}
