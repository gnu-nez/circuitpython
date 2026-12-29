// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/net/bridge.mjs — the simulated board's way out to the network.
// The C module _simnet (port/simnet.c) calls these
// synchronously through the hardware bus's hw.net_* imports; everything
// asynchronous (DNS, connecting, data arriving) happens here between frames,
// and Python polls for it with time.sleep() (modules/network_sim).
//
//   * Off by default: a bridge that isn't enabled answers like a network
//     that isn't there, and programs keep running.
//   * Every lookup, connection, block and close is logged ([net] ...).
//   * Allow and deny lists of host patterns ('example.com', '*.example.com',
//     'example.com:443'); deny wins; an empty allow list allows every public
//     host; private and loopback addresses are blocked unless allowed
//     explicitly (checked again after DNS).
//
// Backends: nodeBackend() (Node's net/tls/dgram/dns), offlineBackend().  The
// browser relay and fetch() backends are separate modules.

const E = { AGAIN: 11, CONNREFUSED: 111, HOSTUNREACH: 113, TIMEDOUT: 110, ACCES: 13, NOENT: 2, NOTCONN: 107 };   // CircuitPython's errno numbers
const STATE = { PENDING: 0, OPEN: 1, CLOSED: 2 };

// ── host patterns and address classes ──

function parsePattern(p) {
    const m = String(p).trim().toLowerCase().match(/^(\*\.)?([^:]+)(?::(\d+))?$/);
    return m ? { wildcard: Boolean(m[1]), host: m[2], port: m[3] ? Number(m[3]) : null } : null;
}

function matches(pattern, host, port) {
    if (!pattern) return false;
    if (pattern.port !== null && pattern.port !== port) return false;
    host = host.toLowerCase();
    return pattern.wildcard ? host === pattern.host || host.endsWith('.' + pattern.host) : host === pattern.host;
}

export function isPrivateAddress(addr) {
    const a = String(addr).toLowerCase();
    if (a === 'localhost' || a === '::1' || a === '::' || a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe80')) return true;
    const v4 = a.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (!v4) return false;
    const [b0, b1] = [Number(v4[1]), Number(v4[2])];
    return b0 === 127 || b0 === 10 || b0 === 0 || (b0 === 172 && b1 >= 16 && b1 <= 31) ||
        (b0 === 192 && b1 === 168) || (b0 === 169 && b1 === 254);
}

/** The allow/deny/private-address rules, shared by the bridge and the relay. */
export class Policy {
    constructor({ allow = [], deny = [] } = {}) { this.set({ allow, deny }); }
    set({ allow = [], deny = [] }) {
        this.allowList = allow.map(String);
        this.denyList = deny.map(String);
        this.allow = this.allowList.map(parsePattern).filter(Boolean);
        this.deny = this.denyList.map(parsePattern).filter(Boolean);
    }
    blocked(host, port) {
        if (this.deny.some((p) => matches(p, host, port))) return 'on the deny list';
        const explicitly = this.allow.some((p) => matches(p, host, port));
        if (this.allow.length && !explicitly) return 'not on the allow list';
        if (isPrivateAddress(host) && !explicitly) return 'a private or loopback address (allow it explicitly to reach it)';
        return null;
    }
}

// The simulated LAN's mDNS registry (modules/network_sim/mdns.py through _simnet.mdns): the services every simulated
// board in this JavaScript session advertises, so boards find each other; a board's own aren't in its own answers.
const MDNS_LAN = new Map();       // "bridge id|type|proto|instance" -> { owner, hostname, instance, type, proto, port, txt, ip }
let mdnsBridges = 0;

export class NetworkBridge {
    /**
     * @param {object} o {enabled, allow: [patterns], deny: [patterns], backend, log(line)}
     */
    constructor({ enabled = false, allow = [], deny = [], backend = offlineBackend(), log = null } = {}) {
        this.enabled = Boolean(enabled);
        this.policy = new Policy({ allow, deny });
        this.backend = backend;
        this.logLines = [];
        this.onLog = log;
        this._next = 1;
        this._handles = new Map();
    }

    // The backend; one that brings connections to the board (the relay's forwarded ports) is told of this bridge.
    get backend() { return this._backend; }
    set backend(b) { this._backend = b; b?.attach?.(this); }

    log(line) {
        const text = `[net] ${line}`;
        this.logLines.push({ t: new Date().toISOString(), text });
        if (this.logLines.length > 500) this.logLines.shift();
        if (this.onLog) this.onLog(text);
    }

    /** Why a connection to host:port isn't allowed, or null if it is. */
    blocked(host, port) { return this.policy.blocked(host, port); }

    /** Change the lists (the page's network panel). */
    setLists({ allow = [], deny = [] }) { this.policy.set({ allow, deny }); }

    status() {
        return { enabled: this.enabled, backend: this.backend.name, allow: this.policy.allowList, deny: this.policy.denyList,
            open: [...this._handles.values()].filter((h) => h.state === STATE.OPEN).length };
    }

    // ── what _simnet calls (all synchronous) ──

    resolve(host) {
        const id = this._next++;
        const h = { kind: 'dns', host, result: null };
        this._handles.set(id, h);
        if (!this.enabled) { h.result = { error: -E.HOSTUNREACH }; return id; }
        const why = this.blocked(host, null);
        if (why && !isPrivateAddress(host)) { this.log(`lookup ${host}: blocked (${why})`); h.result = { error: -E.ACCES }; return id; }
        const ok = (addrs) => { h.result = { addrs }; this.log(`lookup ${host} -> ${addrs.join(', ')}`); };
        const failed = (e) => { h.result = { error: -E.NOENT }; this.log(`lookup ${host}: failed (${e.code || e.message})`); };
        // A backend that knows at once (the stand-ins: resolveSync) answers before the program polls:
        // the answer is there even where the program can't wait (a lookup inside a call from C,
        // without JSPI: adafruit_ntp looks its servers up in a property's getter).
        if (this.backend.resolveSync) {
            try { ok(this.backend.resolveSync(host)); } catch (e) { failed(e); }
            return id;
        }
        this.backend.resolve(host).then(ok, failed);
        return id;
    }

    /** DNS result: null while pending, {addrs} or {error}. */
    result(id) { return this._handles.get(id)?.result ?? null; }

    open(kind, host, port, tls, serverName) {
        const id = this._next++;
        const h = { kind, host, port, tls, serverName, state: STATE.PENDING, error: 0, inbox: [], rx: 0, tx: 0, conn: null };
        this._handles.set(id, h);
        const label = `${kind === 'udp' ? 'udp' : 'connect'} ${serverName || host}:${port}${tls ? ' (TLS)' : ''}`;
        if (!this.enabled) { this._fail(h, -E.HOSTUNREACH); return id; }
        const why = this.blocked(serverName || host, port) || (serverName && serverName !== host ? this.blocked(host, port) : null);
        if (why) { this.log(`${label}: blocked (${why})`); this._fail(h, -E.ACCES); return id; }
        const opening = this.backend.open({ kind, host, port, tls, serverName }, {
            opened: (remote) => {
                if (remote && isPrivateAddress(remote) && this.blocked(remote, port)) {
                    this.log(`${label}: blocked (${remote} is a private address)`);
                    h.conn?.close(); this._fail(h, -E.ACCES); return;
                }
                h.state = STATE.OPEN; this.log(`${label} -> open${remote ? ' ' + remote : ''}`);
            },
            data: (bytes) => { h.inbox.push(bytes); h.rx += bytes.length; },
            closed: () => {
                if (h.state === STATE.OPEN) this.log(`${label}: closed (received ${h.rx} B, sent ${h.tx} B)`);
                if (h.state >= 0) h.state = STATE.CLOSED;    // a failure stays a failure (Node closes after an error)
            },
            failed: (code) => {
                const err = { ECONNREFUSED: E.CONNREFUSED, ETIMEDOUT: E.TIMEDOUT, ENOTFOUND: E.NOENT }[code] || E.HOSTUNREACH;
                this.log(`${label}: failed (${code})`);
                this._fail(h, -err);
            },
        });
        // A backend may open at once (the stand-ins return the connection, not a promise of it).
        if (opening && typeof opening.then === 'function') opening.then((conn) => { h.conn = conn; }, () => {});
        else h.conn = opening;
        return id;
    }

    _fail(h, err) { h.state = err; h.error = err; }

    /** 0 pending, 1 open, 2 closed (and nothing left to read), or -errno. */
    state(id) {
        const h = this._handles.get(id);
        if (!h) return -E.HOSTUNREACH;
        if (h.state === STATE.CLOSED && h.inbox.length) return STATE.OPEN;
        return h.state;
    }

    send(id, bytes, toHost = null, toPort = 0) {
        const h = this._handles.get(id);
        // A connection the other side has closed is an error, not "try again": adafruit_requests
        // sends again on EAGAIN, for ever, on a kept-alive socket the server had closed; on
        // another error it opens a new one, as on a board.
        if (!h || h.state === STATE.CLOSED) return -E.NOTCONN;
        if (h.state !== STATE.OPEN || !h.conn) return h.state < 0 ? h.state : -E.AGAIN;
        h.conn.write(bytes, toHost, toPort);
        h.tx += bytes.length;
        return bytes.length;
    }

    /** How many received bytes are waiting (the ESP32 coprocessor model's AVAIL_DATA). */
    available(id) {
        const h = this._handles.get(id);
        return h ? h.inbox.reduce((n, b) => n + b.length, 0) : 0;
    }

    /** Up to `max` received bytes; an empty array means none yet (or end of stream: see state). */
    recv(id, max) {
        const h = this._handles.get(id);
        if (!h || !h.inbox.length) return new Uint8Array(0);
        const first = h.inbox[0];
        if (first.length <= max) { h.inbox.shift(); return first; }
        h.inbox[0] = first.subarray(max);
        return first.subarray(0, max);
    }

    close(id) {
        const h = this._handles.get(id);
        if (!h) return;
        if (h.kind === 'listen') { this.log(`listen on port ${h.port}: closed`); this._handles.delete(id); return; }
        h.conn?.close();
        if (h.state === STATE.OPEN && !h.inbound) this.log(`connect ${h.serverName || h.host}:${h.port}: closed by the program (received ${h.rx} B, sent ${h.tx} B)`);
        this._handles.delete(id);
    }

    // ── The program's server: socketpool's listen and accept, and the host's visitors ──

    /** A listening socket on port (a program's server); its connections come from visit().  ownAp: on the
     *  board's own access point (wifi.radio.start_ap), whose stations reach it with the network off. */
    listen(port, { ownAp = false } = {}) {
        if (!this.enabled && !ownAp) return -E.HOSTUNREACH;
        const id = this._next++;
        this._handles.set(id, { kind: 'listen', port, state: STATE.OPEN, queue: [], inbox: [], rx: 0, tx: 0, conn: null });
        this.log(`listen on port ${port}${ownAp ? ' (on the board\'s own access point)' : ''}`);
        return id;
    }

    /** The board's network stack reset, as a board's is: at a program's end (scope 1) what the program opened goes (the
     *  ports' socket_user_reset), its supervisor's (the web workflow's) stays; at the chip's start (scope 0) all of
     *  it.  Only what the board opened itself (through the hw imports): an ESP32 co-processor's model keeps its own. */
    reset(scope) {
        for (const [id, h] of this._handles) {
            if (h.stack === 'supervisor' ? scope === 0 : h.stack === 'program') { h.state = STATE.CLOSED; this.close(id); }
        }
        if (scope === 0) this.withdrawMdns();          // (its mDNS responder starts again too)
    }

    /** The board's mDNS services leave the simulated LAN: its chip's start, its power off (the simulator closed). */
    withdrawMdns() {
        for (const [k, v] of MDNS_LAN) if (v.owner === this._mdnsId) MDNS_LAN.delete(k);
    }

    // A handle the board opened through its hw imports, marked with whose it is (net_reset).
    _stack(id, stack) {
        const h = id > 0 ? this._handles.get(id) : null;
        if (h) h.stack = stack;
        return id;
    }

    /** The next connection waiting on a listening socket: its id, or -EAGAIN while none waits. */
    accept(id) {
        const h = this._handles.get(id);
        if (!h || h.kind !== 'listen') return -E.NOTCONN;
        const c = h.queue.shift();
        return c === undefined ? -E.AGAIN : c;
    }

    /** How many connections wait on a listening socket (the ESP32 coprocessor model's data-ready line). */
    waiting(id) {
        const h = this._handles.get(id);
        return h && h.kind === 'listen' ? h.queue.length : 0;
    }

    /** Where an accepted connection comes from: { host, port } (a visitor's address and a port of its own). */
    peer(id) {
        const h = this._handles.get(id);
        return h && h.inbound ? { host: h.host, port: 49152 + (id % 16384) } : null;
    }

    /** The ports the program listens on. */
    listening() { return [...this._handles.values()].filter((h) => h.kind === 'listen').map((h) => h.port); }

    /**
     * Connect to the program's server on port, as a browser or another device on its Wi-Fi network
     * would (the page, MCP, a test): null if nothing listens there (refused).  The visitor sends
     * (send(text or bytes)), reads what came back (text(), bytes()), and response(timeoutMs) waits
     * until the program closes the connection, or an HTTP reply is complete by its Content-Length.
     * A stream instead (a real browser's connection, forwarded from a port on this computer:
     * js/net/forward.mjs, tools/netrelay.mjs): onData(bytes) gets what the program sends as it
     * sends it (then nothing is kept for bytes()), onClose() its close.
     */
    visit(port, { from = '192.168.4.10', onData = null, onClose = null } = {}) {
        const listener = [...this._handles.values()].reverse().find((h) => h.kind === 'listen' && h.port === port);
        if (!listener) { this.log(`visit port ${port}: refused (nothing listens there)`); return null; }
        const id = this._next++, chunks = [];
        let closed = false;
        const h = { kind: 'tcp', host: from, port, inbound: true, state: STATE.OPEN, error: 0, inbox: [], rx: 0, tx: 0,
            conn: {
                write: (bytes) => { if (onData) onData(bytes.slice()); else chunks.push(bytes.slice()); },
                close: () => { if (!closed) { closed = true; onClose?.(); } },
            } };
        this._handles.set(id, h);
        listener.queue.push(id);
        this.log(`visit port ${port} from ${from}`);
        const bytes = () => { const n = chunks.reduce((a, c) => a + c.length, 0), out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; } return out; };
        const text = () => new TextDecoder().decode(bytes());
        const complete = () => {
            if (closed) return true;
            const t = text(), end = t.indexOf('\r\n\r\n');
            if (end < 0) return false;
            const m = t.slice(0, end).match(/\r\ncontent-length:\s*(\d+)/i);
            return Boolean(m) && new TextEncoder().encode(t.slice(end + 4)).length >= Number(m[1]);
        };
        return {
            send: (data) => { const b = typeof data === 'string' ? new TextEncoder().encode(data) : data; h.inbox.push(b); h.rx += b.length; },
            close: () => { if (h.state === STATE.OPEN) h.state = STATE.CLOSED; },
            get closed() { return closed; },
            bytes, text,
            response: (timeoutMs = 10000) => new Promise((resolve, reject) => {
                const t0 = Date.now();
                const tick = () => {
                    if (complete()) return resolve(text());
                    if (Date.now() - t0 > timeoutMs) return reject(new Error(`no complete reply from port ${port} in ${timeoutMs} ms (received: ${JSON.stringify(text().slice(0, 120))})`));
                    setTimeout(tick, 10);
                };
                tick();
            }),
        };
    }

    /** The hw.net_* imports for HardwareBus (bus.attachNetwork(bridge)). */
    imports(bus) {
        const str = (ptr, len) => new TextDecoder().decode(bus._bytes(ptr, len));
        return {
            net_enabled: () => (this.enabled ? 1 : 0),
            net_mdns: (reqPtr, reqLen, outPtr, outCap) => {
                const req = JSON.parse(str(reqPtr, reqLen)), me = (this._mdnsId ||= ++mdnsBridges);
                let reply = [];
                if (req.op === 'advertise' && this.enabled) {
                    MDNS_LAN.set(`${me}|${req.type}|${req.proto}|${req.instance}`, { owner: me, hostname: req.hostname, instance: req.instance, type: req.type, proto: req.proto, port: req.port, txt: req.txt || [], ip: req.ip || null });
                } else if (req.op === 'withdraw') {
                    for (const [k, v] of MDNS_LAN) if (v.owner === me) MDNS_LAN.delete(k);
                } else if (req.op === 'find' && this.enabled) {
                    reply = [...MDNS_LAN.values()].filter((v) => v.owner !== me && v.type === req.type && v.proto === req.proto)
                        .map(({ owner, ...v }) => v);
                }
                // (format "tsv", for C (port/mdns_sim.c): a line each, hostname, instance, port and address, tab-separated)
                const text = new TextEncoder().encode(req.format === 'tsv'
                    ? reply.map((v) => [v.hostname, v.instance, v.port, v.ip || ''].join('\t')).join('\n')
                    : JSON.stringify(reply));
                bus._bytes(outPtr, Math.min(outCap, text.length)).set(text.subarray(0, outCap));
                return Math.min(outCap, text.length);
            },
            net_resolve: (hostPtr, hostLen) => this.resolve(str(hostPtr, hostLen)),
            net_result: (id, outPtr, outCap) => {
                const r = this.result(id);
                if (!r) return -E.AGAIN;
                if (r.error) return r.error;
                const text = new TextEncoder().encode(r.addrs.join(','));
                bus._bytes(outPtr, Math.min(outCap, text.length)).set(text.subarray(0, outCap));
                return Math.min(outCap, text.length);
            },
            net_open: (udp, hostPtr, hostLen, port, tls, sniPtr, sniLen) =>
                this._stack(this.open(udp ? 'udp' : 'tcp', str(hostPtr, hostLen), port, Boolean(tls), sniLen ? str(sniPtr, sniLen) : null), 'program'),
            net_state: (id) => this.state(id),
            // (Bit 16: on the board's own access point; bit 17: the supervisor's, the web workflow's, which a
            // program's end leaves open.  What's opened here is the board's own stack's: net_reset's.)
            net_listen: (port) => this._stack(this.listen(port & 0xFFFF, { ownAp: (port & 0x10000) !== 0 }), (port & 0x20000) ? 'supervisor' : 'program'),
            net_accept: (id) => this._stack(this.accept(id), this._handles.get(id)?.stack || 'program'),
            net_send: (id, ptr, len, toPtr, toLen, toPort) =>
                this.send(id, bus._bytes(ptr, len).slice(), toLen ? str(toPtr, toLen) : null, toPort),
            net_recv: (id, ptr, cap) => {
                const data = this.recv(id, cap);
                if (data.length) { bus._bytes(ptr, data.length).set(data); return data.length; }
                const st = this.state(id);
                return st === STATE.CLOSED ? 0 : st < 0 ? st : -E.AGAIN;
            },
            net_reset: (scope) => { this.reset(scope); return 0; },
            net_close: (id) => { this.close(id); return 0; },
        };
    }
}

/** No network: lookups and connections fail as if the internet were down. */
export function offlineBackend() {
    return {
        name: 'offline',
        resolve: () => Promise.reject(Object.assign(new Error('offline'), { code: 'ENOTFOUND' })),
        open: (_req, ev) => { setTimeout(() => ev.failed('EHOSTUNREACH'), 0); return Promise.resolve(null); },
    };
}

/** Node.js: real DNS, TCP, TLS (with certificate checks) and UDP. */
export async function nodeBackend({ caCerts = null } = {}) {
    const [net, tls, dgram, dns] = await Promise.all([import('node:net'), import('node:tls'), import('node:dgram'), import('node:dns')]);
    return {
        name: 'node',
        resolve: (host) => dns.promises.lookup(host, { all: true, family: 4 }).then((r) => r.map((a) => a.address)),
        open: async ({ kind, host, port, tls: useTls, serverName }, ev) => {
            if (kind === 'udp') {
                const sock = dgram.createSocket('udp4');
                sock.on('message', (msg) => ev.data(new Uint8Array(msg)));
                sock.on('error', (e) => ev.failed(e.code || 'EHOSTUNREACH'));
                sock.connect(port, host, () => ev.opened(sock.remoteAddress().address));
                return { write: (b) => sock.send(b), close: () => { try { sock.close(); } catch { /* closed */ } } };
            }
            const options = { host, port, servername: serverName || host, ...(caCerts ? { ca: caCerts } : {}) };
            const sock = useTls ? tls.connect(options) : net.connect(options);
            sock.setTimeout(15000, () => { sock.destroy(); ev.failed('ETIMEDOUT'); });
            sock.once(useTls ? 'secureConnect' : 'connect', () => { sock.setTimeout(0); ev.opened(sock.remoteAddress); });
            sock.on('data', (b) => ev.data(new Uint8Array(b)));
            sock.on('error', (e) => ev.failed(e.code || 'EHOSTUNREACH'));
            sock.on('close', () => ev.closed());
            return { write: (b) => sock.write(b), close: () => sock.destroy() };
        },
    };
}
