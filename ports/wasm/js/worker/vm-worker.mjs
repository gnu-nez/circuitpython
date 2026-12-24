// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/worker/vm-worker.mjs — board.html's worker mode (?worker): the VM, the
// hardware bus and the real device models run here, off the page's thread,
// so a program that computes for a long time doesn't stall the page.  The
// page (js/worker/remote-board.mjs) keeps twins of the models to draw them
// and sends the user's input; this worker answers:
//   init      start the board (its wasm, its board module's attachBoard, the
//             page's canvas as an OffscreenCanvas when the board draws one)
//   call/set  a method or property of a model, by path from the devices
//   board     the board's own commands (execFile, writeFile, ctrlC, ...)
//   attach    a module function given the bus (a FeatherWing, a sensor), its
//             result kept under the call's id
//   snap      the models' data, the pin levels, the bus's transfer counts (the wiring view's activity) and the board's state
// Sound goes back to the page, which has WebAudio (a worker has none).

import { withCustomParts } from '../custom/board.mjs';
import { CircuitPython } from '../board.mjs';
import { makeDebugger } from '../debugger.mjs';
import { AudioSink } from '../audio/sink.mjs';
import { snapshot, resolve } from './mirror.mjs';
// Loaded with the worker, not on first use: a probe's recording must start at once, before a
// program run straight after it makes its first transactions.
import { LogicRecorder } from '../analyzer/recorder.mjs';
import { applyToRecorder } from '../analyzer/directives.mjs';
import { BleAir, BleRadio } from '../devices/ble.mjs';
import { NetworkBridge, offlineBackend } from '../net/bridge.mjs';
import { relayBackend } from '../net/relay-client.mjs';
import { fetchBackend } from '../net/fetch-http.mjs';
import { standinsBackend } from '../net/standins.mjs';
import { ConsoleLines } from '../console-lines.mjs';

let board = null, devices = {}, entry = null;
let ble = null;                     // { air, radio, phone }: the board's Bluetooth (boards with _bleio)
let dbg = null;                     // the debugger, in a debug build (?debug)
let network = null;                 // the network bridge (Wi-Fi boards): off until the page's Network card turns it on
const results = new Map();          // call id -> its result (a part the page attached)
let analyzer = null;               // the logic analyzer's recorder (js/analyzer), made when first used
const attached = new Set();         // the ids of parts attached with 'attach': in every snapshot
const links = new Map();            // link id -> its unlink (a BroadcastChannel between tabs, run here where the models are)
const post = (m, transfer = []) => self.postMessage(m, transfer);
// The console's writes: the host's own lines ([net] stand-in ..., announcements) after what the program has printed,
// never inside a line of it (js/console-lines.mjs).
const lines = new ConsoleLines((text) => post({ t: 'out', text }), () => board?._flushSerial());

class RelaySink extends AudioSink {
    constructor() { super({ context: null, enabled: () => true }); this.bus = null; }
    _speakerOn() {
        const b = this.bus;
        return entry.speakerEnablePin === undefined || b?.readPin(entry.speakerEnablePin) === 1 || Boolean(b?.speakerOutputs?.some((on) => on()));
    }
    play(samples, rate, bits, channels, signed, loop) {
        const id = super.play(samples, rate, bits, channels, signed, loop);
        post({ t: 'audio', op: 'play', id, on: this._speakerOn(), args: [samples.slice(), rate, bits, channels, signed, loop] });
        return id;
    }
    playEncoded(bytes, kind, loop, ms) {
        const id = super.playEncoded(bytes, kind, loop, ms);
        post({ t: 'audio', op: 'playEncoded', id, on: this._speakerOn(), args: [bytes.slice(), kind, loop, ms] });
        return id;
    }
    // (CircuitPython's own outputs stream: port/audio_stream.c.  The page's sink plays each chunk as it comes.)
    streamOpen(rate, bits, channels, signed, loop) {
        const id = super.streamOpen(rate, bits, channels, signed, loop);
        post({ t: 'audio', op: 'streamOpen', id, on: this._speakerOn(), args: [rate, bits, channels, signed, loop] });
        return id;
    }
    // (A routed stream's chunk goes with the gain the board gives its route now: the page plays it at that.)
    streamWrite(id, bytes) {
        super.streamWrite(id, bytes);
        const e = this.playing.get(id), g = e ? this._routeGain(e) : null;
        post({ t: 'audio', op: 'streamWrite', id, args: g === null ? [bytes.slice()] : [bytes.slice(), g] });
    }
    streamRoute(id, route) { super.streamRoute(id, route); post({ t: 'audio', op: 'streamRoute', id, args: [route] }); }
    streamClose(id) { super.streamClose(id); post({ t: 'audio', op: 'streamClose', id }); }
    stop(id) { super.stop(id); post({ t: 'audio', op: 'stop', id }); }
    tone(key, frequency, duty) { super.tone(key, frequency, duty); post({ t: 'audio', op: 'tone', on: this._speakerOn(), args: [key, frequency, duty] }); }
    pause(id, paused) { super.pause(id, paused); post({ t: 'audio', op: 'pause', id, args: [paused] }); }
}

async function init(m) {
    entry = m.entry;
    const boardModule = m.moduleUrl ? await import(m.moduleUrl) : null;
    const sink = m.audio ? new RelaySink() : null;
    board = await CircuitPython.create({
        jspi: m.jspi !== false,               // the page's ?jspi=0: never suspend the whole stack
        safeModeWait: m.safeModeWait !== false,   // (the page's ?safemodewait=0: the start-up window skipped, for tests)
        wasmUrl: m.wasmUrl,
        canvas: m.canvas || null,
        persist: false,
        autoLifecycle: false,
        fatImage: m.fatImage || null,         // a FAT build's stored drive (the page's)
        storage: m.storage || 'board',        // the drive's size: the board's, or 'large' (the page's storage select)
        onStdout: (text) => lines.write(text),
        onStderr: (text) => { if (!text.startsWith('[sup]')) lines.write(text); },
        setupDevices: (bus) => {
            bus.onAnnounce = (text) => lines.host(text + '\n');
            // The program's logic-analyzer directives: the recorder's part here, at once (in step
            // with the program), then the page's (probes, filter, ...).
            bus.onLogic = (d) => {
                analyzer ||= new LogicRecorder(bus);
                analyzer.rebind(bus);
                applyToRecorder(d, analyzer);
                post({ t: 'logic', d });
            };
            if (sink) { sink.bus = bus; bus.attachAudio(sink); }
            if (m.network) {              // the bridge, here with the bus; the page's Network card sets it ('net')
                network = bus.attachNetwork(new NetworkBridge({ enabled: false, backend: offlineBackend(), log: (line) => post({ t: 'netlog', line }) }));
            }
            if (m.ble) {                  // the Bluetooth card's radio, air and phone, here with the models
                const air = new BleAir();
                const radio = new BleRadio().attach(bus);
                const phone = new BleRadio({ name: 'Phone' });
                air.add(radio); air.add(phone);
                ble = { air, radio, phone };
            }
            return withCustomParts((b, o) => (boardModule ? boardModule.attachBoard(b, o) : {}), m.custom || null)(bus, { ...(entry.attach || {}), ...(m.options || {}) });
        },
    });
    devices = board.devices || {};
    if (sink && boardModule?.audioGain) sink.routeGain = (route) => boardModule.audioGain(devices, route);
    if (m.debug) dbg = makeDebugger(board._exports);
    post({ t: 'ready', id: m.id, value: { width: board.displayWidth, height: board.displayHeight } });
}

function reply(id, value, error) { if (id !== undefined && id !== null) post({ t: 'reply', id, value, error }); }

let snapFailed = null;               // the last snapshot's error, said once (null: the last one worked)

/** The models' data, the parts', the pin levels and the board's state, for the page's twins. */
function makeSnapshot() {
    // Models that compute what they show from the VM's memory (the Unicorn's
    // matrix) do it now, so the snapshot carries it.
    for (const d of Object.values(devices)) { try { d?.beforeSnapshot?.(); } catch { /* a model mid-update */ } }
    const parts = {};
    for (const id of attached) parts[id] = snapshot(results.get(id));
    const a = board.bus?.activity;
    const snap = { t: 'snap', devices: snapshot(devices), parts, pins: pins(), state: board.state, frames: board.frameCount,
        activity: a ? { i2c: a.i2c, spi: a.spi, pixels: a.pixels } : null };
    if (dbg) { const stopped = dbg.stopped(); snap.debug = { stopped, state: stopped ? dbg.state() : null }; }
    if (ble) {
        const names = {};
        for (const r of ble.air.others(ble.phone.id)) names[r.id] = r.name;
        snap.ble = { radio: snapshot(ble.radio), others: ble.air.others(ble.radio.id).map((r) => ({ id: r.id, name: r.name, advertising: Boolean(r.advertising) })),
            names, phoneEvents: ble.phone.queue.splice(0) };
    }
    return snap;
}

function pins() {
    const bus = board?.bus;
    if (!bus) return null;
    const out = new Uint8Array(64);
    for (let p = 0; p < 64; p++) out[p] = bus.readPin(p) ? 1 : 0;
    return out;
}

self.onmessage = async (e) => {
    const m = e.data;
    try {
        switch (m.t) {
        case 'init': await init(m); break;
        case 'call': {
            const target = resolve(devices, m.path, results);
            const r = target?.[m.method]?.(...m.args);
            if (r && typeof r === 'object') {
                results.set(m.id, r);
                if (results.size > 500) results.delete(results.keys().next().value);   // keep the recent ones
            }
            break;
        }
        case 'set': {
            const target = resolve(devices, m.path, results);
            if (target) target[m.key] = m.ref !== undefined ? results.get(m.ref) : m.value;
            break;
        }
        case 'board': {
            const r = await board[m.method](...(m.args || []));
            reply(m.id, r === undefined ? null : r);
            break;
        }
        case 'analyzer': {                // the logic analyzer's recorder, on the real bus
            analyzer ||= new LogicRecorder(board.bus);   // synchronous: no request can overtake another
            analyzer.rebind(board.bus);
            const a = m.args || [];
            const r = m.op === 'start' ? analyzer.start() : m.op === 'stop' ? analyzer.stop() : m.op === 'clear' ? analyzer.clear()
                : m.op === 'status' ? { running: analyzer.running, t0: analyzer.t0, now: analyzer.now(), dropped: analyzer.dropped, seconds: analyzer.seconds, maxEvents: analyzer.maxEvents }
                : m.op === 'limits' ? analyzer.setLimits(a[0] || {})
                : m.op === 'view' ? analyzer.view(a[0], a[1], a[2], a[3], a[4] || {}).map((v) => ({ ...v, clock: analyzer.clockFor(v.pin) }))
                : m.op === 'devices' ? analyzer.devices()
                : m.op === 'matching' ? analyzer.matching(a[0])
                : m.op === 'nextMatch' ? analyzer.nextMatch(a[0], a[1], a[2])
                : m.op === 'transactions' ? analyzer.transactions(a[0], { limit: a[1] })
                : m.op === 'findTrigger' ? analyzer.findTrigger(a[0], a[1])
                : m.op === 'summary' ? analyzer.summary(a[0], a[1], a[2]) : null;
            reply(m.id, r === undefined ? null : r);
            break;
        }
        case 'attach': {                  // a module function on the real bus: attachWing(bus, ...), attachI2CPart(bus, ...)
            const mod = await import(m.moduleUrl);
            const r = mod[m.fn](board.bus, ...m.args);
            results.set(m.id, r);
            attached.add(m.id);
            break;
        }
        case 'link': {                    // a module function given a model (linkIr(devices), linkLoRaAir(air)): returns its unlink
            const mod = await import(m.moduleUrl);
            const target = m.path[0] === '__ble' ? resolve(ble, m.path.slice(1), results) : resolve(devices, m.path, results);
            links.set(m.id, mod[m.fn](target, m.options || {}));
            break;
        }
        case 'unlink': { links.get(m.id)?.(); links.delete(m.id); break; }
        case 'net': {                     // the Network card's settings: on/off, the backend, the allow and deny lists
            if (!network) break;
            network.enabled = Boolean(m.enabled);
            network.backend = !m.enabled ? offlineBackend() : m.backend === 'relay' ? relayBackend(m.relay)
                : m.backend === 'standins' ? standinsBackend({ log: (line) => lines.host(line + '\n') }) : fetchBackend();
            network.setLists({ allow: m.allow || [], deny: m.deny || [] });
            network.log(m.enabled ? `network on, through ${network.backend.name}; allow: ${(m.allow || []).join(', ') || 'any public host'}${(m.deny || []).length ? '; deny: ' + m.deny.join(', ') : ''}` : 'network off');
            break;
        }
        case 'dbg': {                     // the debugger card: breakpoints, resume, pause, eval
            if (!dbg) break;
            const r = dbg[m.op](...(m.args || []));
            reply(m.id, r === undefined ? null : r);
            break;
        }
        case 'ble': {                     // the card's phone: a request on the air (scan, connect, write, ...)
            if (m.op === 'request') reply(m.id, ble.phone.request(m.req));
            else if (m.op === 'forget') ble.air.remote.clear();
            break;
        }
        case 'snap': {
            // Always answered: the page asks for one snapshot at a time and waits for the answer,
            // so a snapshot that failed (a model's data throwing) and went unanswered froze the
            // page's view of the board while the program ran on (review finding R56).  A failure
            // is answered with its error, and said on the console once until a snapshot works.
            // (Posting it is inside: a value that can't be cloned fails there.)
            try {
                post({ ...makeSnapshot(), seq: m.seq });      // (the request's number back: remote-board.mjs)
                snapFailed = null;
            } catch (err) {
                const why = String(err?.message || err);
                if (why !== snapFailed) lines.host(`[worker] snap: ${why}\n`);
                snapFailed = why;
                post({ t: 'snap', error: why, seq: m.seq });
            }
            break;
        }
        }
    } catch (err) {
        if (m.id !== undefined) reply(m.id, null, String(err?.message || err));
        lines.host(`[worker] ${m.t}: ${err?.message || err}\n`);
    }
};
