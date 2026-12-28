// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// HTTP and websocket clients over the network bridge's visit() (a browser on the board's Wi-Fi network), for tests:
// they run the simulator's frames while they wait.

import { createHash, randomBytes } from 'node:crypto';

/** An HTTP/1.1 request; resolves with { status, headers, body (Buffer) } once the reply is complete (Content-Length,
 *  chunked's last chunk, or the close), { status: 0 } if nothing listens there, or { status: -1, raw } on a timeout. */
export async function http(sim, port, { method = 'GET', path = '/', headers = {}, body = null, timeoutMs = 10000 } = {}) {
    const v = sim.network.visit(port);
    if (!v) return { status: 0 };
    const b = body == null ? null : Buffer.from(body);
    const h = { Host: '192.168.4.3', ...headers };
    if (b) h['Content-Length'] = String(b.length);
    v.send(`${method} ${path} HTTP/1.1\r\n` + Object.entries(h).map(([k, x]) => `${k}: ${x}\r\n`).join('') + '\r\n');
    if (b) v.send(new Uint8Array(b));
    const parse = () => {
        const raw = Buffer.from(v.bytes());
        const end = raw.indexOf('\r\n\r\n');
        if (end < 0) return null;
        const lines = raw.subarray(0, end).toString('latin1').split('\r\n');
        const status = Number(lines[0].split(' ')[1]);
        const hd = {};
        for (const l of lines.slice(1)) { const i = l.indexOf(':'); hd[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim(); }
        const rest = raw.subarray(end + 4);
        if (hd['content-length'] !== undefined) {
            const n = Number(hd['content-length']);
            return rest.length >= n ? { status, headers: hd, body: rest.subarray(0, n) } : null;
        }
        if ((hd['transfer-encoding'] || '').includes('chunked')) {
            const out = [];
            for (let o = 0; ;) {
                const e = rest.indexOf('\r\n', o);
                if (e < 0) return null;
                const n = parseInt(rest.subarray(o, e).toString(), 16);
                if (n === 0) return { status, headers: hd, body: Buffer.concat(out) };
                if (rest.length < e + 2 + n + 2) return null;
                out.push(rest.subarray(e + 2, e + 2 + n));
                o = e + 2 + n + 2;
            }
        }
        return v.closed || status === 204 || status === 101 ? { status, headers: hd, body: rest } : null;
    };
    let r = null;
    await sim.waitFor({ timeoutMs, minMs: 5, until: () => (r = parse()) !== null || v.closed });
    return r || parse() || { status: -1, raw: Buffer.from(v.bytes()).toString('latin1').slice(0, 300) };
}

/** A websocket over visit(): { ok (the handshake's accept checked), send(data, opcode), frames() (the complete frames
 *  since the last call: [{ opcode, data (Buffer), text }]), close() }; null if nothing listens there. */
export async function websocket(sim, port, path, headers = {}) {
    const v = sim.network.visit(port);
    if (!v) return null;
    const key = randomBytes(16).toString('base64');
    v.send(`GET ${path} HTTP/1.1\r\nHost: 192.168.4.3\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\n`
        + 'Sec-WebSocket-Version: 13\r\n' + Object.entries(headers).map(([k, x]) => `${k}: ${x}\r\n`).join('') + '\r\n');
    let end = -1;
    await sim.waitFor({ timeoutMs: 5000, minMs: 5, until: () => (end = Buffer.from(v.bytes()).indexOf('\r\n\r\n')) >= 0 || v.closed });
    const head = end >= 0 ? Buffer.from(v.bytes()).subarray(0, end).toString('latin1') : '';
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    let off = end + 4;
    return {
        head,
        ok: /^HTTP\/1\.1 101/.test(head) && head.includes(`Sec-WebSocket-Accept: ${accept}`),
        send(data, opcode = typeof data === 'string' ? 1 : 2) {
            const p = Buffer.from(data), mask = randomBytes(4);
            const hdr = p.length < 126 ? Buffer.from([0x80 | opcode, 0x80 | p.length]) : Buffer.from([0x80 | opcode, 0x80 | 126, p.length >> 8, p.length & 255]);
            v.send(new Uint8Array(Buffer.concat([hdr, mask, Buffer.from(p.map((x, i) => x ^ mask[i % 4]))])));
        },
        frames() {
            const b = Buffer.from(v.bytes()), out = [];
            while (off + 2 <= b.length) {
                let n = b[off + 1] & 0x7f, h = 2;
                if (n === 126) { if (off + 4 > b.length) break; n = b.readUInt16BE(off + 2); h = 4; }
                if (off + h + n > b.length) break;
                const data = b.subarray(off + h, off + h + n);
                out.push({ opcode: b[off] & 0x0f, data, text: data.toString() });
                off += h + n;
            }
            return out;
        },
        close: () => v.close(),
    };
}
