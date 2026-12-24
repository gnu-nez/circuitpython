// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/net/fetch-http.mjs — the network bridge's backend for a browser page
// without the local relay: HTTP(S) only, answered with fetch().  The program
// still writes a real HTTP request to its socket (adafruit_requests runs
// unchanged); this reads it, makes the request with fetch(), and plays the
// response back as HTTP/1.1 bytes.  The site's CORS rules decide what
// answers.  A connection that doesn't carry HTTP (MQTT, raw TCP) and UDP
// aren't reachable without the relay: they're refused.

const enc = new TextEncoder(), dec = new TextDecoder();

export function fetchBackend({ fetchImpl = globalThis.fetch } = {}) {
    return {
        name: 'fetch',
        resolve: async (host) => ['0.0.0.0'],      // fetch resolves names itself; the program only needs an answer
        resolveSync: () => ['0.0.0.0'],            // (at once, so a board waiting in C that can't pause gets it too)
        open: async ({ kind, host, port, tls, serverName }, ev) => {
            if (kind !== 'tcp') { setTimeout(() => ev.failed('EHOSTUNREACH'), 0); return null; }
            setTimeout(() => ev.opened(null), 0);
            let pending = new Uint8Array(0), done = false;
            const tryRequest = async () => {
                const text = dec.decode(pending);
                const end = text.indexOf('\r\n\r\n');
                if (end < 0 || done) return;
                const [start, ...lines] = text.slice(0, end).split('\r\n');
                const [method, path] = start.split(' ');
                const headers = {};
                for (const l of lines) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
                const length = Number(Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-length')?.[1] || 0);
                const bodyStart = enc.encode(text.slice(0, end + 4)).length;
                if (pending.length < bodyStart + length) return;
                done = true;
                const forbidden = /^(host|connection|content-length|user-agent|accept-encoding)$/i;
                const fetchHeaders = Object.fromEntries(Object.entries(headers).filter(([k]) => !forbidden.test(k)));
                const hostName = (serverName || headers.Host || headers.host || host).replace(/:\d+$/, '');
                const url = `${tls ? 'https' : 'http'}://${hostName}${port === (tls ? 443 : 80) ? '' : ':' + port}${path}`;
                try {
                    const res = await fetchImpl(url, { method, headers: fetchHeaders, body: length ? pending.subarray(bodyStart, bodyStart + length) : undefined });
                    const body = new Uint8Array(await res.arrayBuffer());
                    const head = `HTTP/1.1 ${res.status} ${res.statusText || 'OK'}\r\n` +
                        [...res.headers].filter(([k]) => !/^(content-length|transfer-encoding|connection|content-encoding)$/i.test(k)).map(([k, v]) => `${k}: ${v}\r\n`).join('') +
                        `Content-Length: ${body.length}\r\nConnection: close\r\n\r\n`;
                    const out = new Uint8Array(enc.encode(head).length + body.length);
                    out.set(enc.encode(head)); out.set(body, enc.encode(head).length);
                    ev.data(out);
                } catch (e) {
                    ev.failed('ECONNREFUSED');     // fetch refused it: no network, or the site's CORS rules
                    return;
                }
                ev.closed();
            };
            return {
                write: (bytes) => {
                    const n = new Uint8Array(pending.length + bytes.length); n.set(pending); n.set(bytes, pending.length); pending = n;
                    // Only HTTP can be answered with fetch(); anything else needs the relay.
                    const start = dec.decode(pending.subarray(0, 16));
                    if (start.length >= 4 && !/^[A-Z]{3,7}( |$)/.test(start)) { done = true; ev.failed('ECONNREFUSED'); return; }
                    tryRequest();
                },
                close: () => { done = true; },
            };
        },
    };
}
