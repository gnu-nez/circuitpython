// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ble.mjs — Bluetooth LE between simulated boards: "the air" that
// _bleio's stand-in (modules/ble_sim/_bleio.py) talks to over _simhost's
// "ble" channel.  Each board has a BleRadio; radios on one BleAir hear each
// other: advertising and scanning, connecting, each side's GATT table
// (services and characteristics, published by the peripheral), writes from a
// central, and notifications from a peripheral.  The air is in one process
// (tests, MCP); linkBleAir() joins the page's tabs (BroadcastChannel), like IR.
//
// The radio answers _bleio at once and keeps what arrives for it (writes,
// notifications, connections) in a queue the stand-in polls.

let nextAddress = 1;
const addressOf = (n) => [0xC0 | ((n >> 16) & 0x3F), 0x51, 0x4D, (n >> 16) & 0xFF, (n >> 8) & 0xFF, n & 0xFF];

export class BleAir {
    constructor() { this.radios = new Map(); this.remote = new Map(); this.links = []; }
    add(radio) { this.radios.set(radio.id, radio); radio.air = this; this._announce(radio); }
    /** A radio off the air (its board closed): its connections dropped at the other end, as a board switched off. */
    remove(radio) {
        if (this.radios.get(radio.id) !== radio) return;
        for (const [conn, c] of radio.connections) this.deliver({ kind: 'disconnect', to: c.peer, conn });
        radio.connections.clear();
        this.radios.delete(radio.id);
        radio.air = null;
        for (const l of this.links) l.post({ kind: 'gone', id: radio.id });
    }
    /** Everyone heard on the air but this radio: local radios, and other tabs' (linkBleAir). */
    others(id) {
        const out = [];
        for (const r of this.radios.values()) if (r.id !== id) out.push(r.publicState());
        for (const r of this.remote.values()) if (r.id !== id) out.push(r);
        return out;
    }
    /** A message to a radio, here or in another tab. */
    deliver(msg) {
        const r = this.radios.get(msg.to);
        if (r) r.receive(msg);
        else for (const l of this.links) l.post({ kind: 'msg', msg });
    }
    _announce(radio) { for (const l of this.links) l.post({ kind: 'state', state: radio.publicState() }); }
}

export class BleRadio {
    constructor({ name = 'CIRCUITPY' } = {}) {
        this.n = nextAddress++;
        this.id = `ble-${Math.random().toString(36).slice(2, 8)}-${this.n}`;
        this.address = addressOf(this.n);
        this.name = name;
        this.advertising = null;           // { data, scanResponse, connectable }
        this.services = [];                // the GATT table: [{ uuid, chars: [{ uuid, props, value }] }]
        this.connections = new Map();      // conn id -> { peer, role }
        this.queue = [];                   // events for the stand-in
        this.history = [];                 // what happened, for the page and tests
    }

    publicState() {
        return { id: this.id, address: this.address, name: this.name, advertising: this.advertising, services: this.services };
    }

    _log(text) { this.history.push(text); if (this.history.length > 100) this.history.shift(); this.onLog?.(text); }

    receive(msg) {
        if (msg.kind === 'connect') {
            if (!this.advertising?.connectable) return;
            this.connections.set(msg.conn, { peer: msg.from, role: 'peripheral' });
            this.advertising = null;           // a peripheral stops advertising when connected
            this.air?._announce(this);
            this.queue.push({ ev: 'connected', conn: msg.conn, peer: msg.from });
            this._log(`connected (peripheral) to ${msg.from}`);
        } else if (msg.kind === 'disconnect') {
            if (this.connections.delete(msg.conn)) { this.queue.push({ ev: 'disconnected', conn: msg.conn }); this._log('disconnected'); }
        } else if (msg.kind === 'write') {
            const ch = this._char(msg.service, msg.char);
            if (ch) { ch.value = msg.data; this.air?._announce(this); }
            this.queue.push({ ev: 'written', conn: msg.conn, service: msg.service, char: msg.char, data: msg.data });
        } else if (msg.kind === 'notify') {
            this.queue.push({ ev: 'notified', conn: msg.conn, service: msg.service, char: msg.char, data: msg.data });
        }
    }

    _char(service, char) {
        const s = this.services.find((x) => x.uuid === service);
        return s?.chars.find((c) => c.uuid === char) || null;
    }

    /** _bleio's requests (JSON in, JSON out). */
    request(req) {
        const air = this.air;
        switch (req.op) {
        // An HCI board's co-processor (modules/ble_sim/_bleio.py asks before its first command): an AirLift on the bus
        // out of reset in Bluetooth mode (js/devices/esp32spi.mjs: CS low at reset, adafruit_airlift's start_bluetooth).
        case 'hci_ready': return { ready: !!this._bus?.pinDevices.some((d) => d.mode === 'ble') };
        case 'hello':
            if (req.name) this.name = req.name;
            return { id: this.id, address: this.address, name: this.name };
        case 'name': this.name = req.name; air?._announce(this); return {};
        case 'advertise':
            this.advertising = { data: req.data, scanResponse: req.scan_response || [], connectable: req.connectable !== false };
            air?._announce(this);
            this._log('advertising');
            return {};
        case 'stop_advertising': this.advertising = null; air?._announce(this); return {};
        case 'scan':
            return { entries: (air ? air.others(this.id) : []).filter((r) => r.advertising).map((r) => ({
                id: r.id, address: r.address, data: r.advertising.data, scan_response: r.advertising.scanResponse,
                connectable: r.advertising.connectable, rssi: -50 })) };
        case 'connect': {
            const peer = air?.others(this.id).find((r) => r.id === req.peer && r.advertising?.connectable);
            if (!peer) return { error: 'not advertising' };
            const conn = `${this.id}>${peer.id}#${Date.now() % 100000}`;
            this.connections.set(conn, { peer: peer.id, role: 'central' });
            air.deliver({ kind: 'connect', to: peer.id, from: this.id, conn });
            this._log(`connected (central) to ${peer.name || peer.id}`);
            return { conn };
        }
        case 'disconnect': {
            const c = this.connections.get(req.conn);
            if (c) { this.connections.delete(req.conn); air?.deliver({ kind: 'disconnect', to: c.peer, conn: req.conn }); }
            return {};
        }
        case 'publish':                         // the peripheral's GATT table, as its program builds it
            this.services = req.services;
            air?._announce(this);
            return {};
        case 'discover': {
            const c = this.connections.get(req.conn);
            const peer = c && air?.others(this.id).find((r) => r.id === c.peer);
            return { services: peer ? peer.services : [] };
        }
        case 'set_value': {                     // this side's characteristic: notify the connected centrals
            const ch = this._char(req.service, req.char);
            if (ch) ch.value = req.data;
            if (req.notify) for (const [conn, c] of this.connections) if (c.role === 'peripheral') {
                air?.deliver({ kind: 'notify', to: c.peer, conn, service: req.service, char: req.char, data: req.data });
            }
            air?._announce(this);
            return {};
        }
        case 'write': {                         // a central writing the peer's characteristic
            const c = this.connections.get(req.conn);
            if (!c) return { error: 'not connected' };
            air?.deliver({ kind: 'write', to: c.peer, from: this.id, conn: req.conn, service: req.service, char: req.char, data: req.data });
            return {};
        }
        case 'read': {                          // the peer's current value
            const c = this.connections.get(req.conn);
            const peer = c && air?.others(this.id).find((r) => r.id === c.peer);
            const s = peer?.services.find((x) => x.uuid === req.service);
            return { data: s?.chars.find((x) => x.uuid === req.char)?.value || [] };
        }
        case 'poll': { const q = this.queue; this.queue = []; return { events: q, connections: [...this.connections.keys()] }; }
        default: return { error: `unknown op ${req.op}` };
        }
    }

    /** Wire the radio to a bus's _simhost "ble" channel. */
    attach(bus) {
        this._bus = bus;
        bus.hostHandlers.ble = (bytes) => JSON.stringify(this.request(JSON.parse(new TextDecoder().decode(bytes))));
        return this;
    }
}

/** Join this page's tabs into one air (BroadcastChannel), as IR's link does. */
export function linkBleAir(air, { channel = 'cpwasm-ble' } = {}) {
    const bc = new BroadcastChannel(channel);
    const link = { post: (m) => bc.postMessage(m) };
    air.links.push(link);
    bc.onmessage = (e) => {
        const m = e.data;
        if (m.kind === 'state') { air.remote.set(m.state.id, m.state); }
        else if (m.kind === 'gone') { air.remote.delete(m.id); }
        else if (m.kind === 'msg') { const r = air.radios.get(m.msg.to); if (r) r.receive(m.msg); }
        else if (m.kind === 'hello') { for (const r of air.radios.values()) link.post({ kind: 'state', state: r.publicState() }); }
    };
    link.post({ kind: 'hello' });
    for (const r of air.radios.values()) air._announce(r);
    return () => { bc.close(); air.links.splice(air.links.indexOf(link), 1); };
}
