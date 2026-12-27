// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/worker/remote-board.mjs — the page's side of the worker mode (?worker):
// a board object with the commands board.html uses (writeFile, execFile,
// ctrlC, state, devices, bus), while the VM and the real device models run in
// js/worker/vm-worker.mjs.
//
//   devices  twins made by the board module's attachBoard on a bus that never
//            runs, so the board views use them as they use the real ones;
//            each animation frame a snapshot from the worker is written into
//            them, and what the views do outside update() goes to the worker
//            (js/worker/mirror.mjs)
//   bus      the twins' bus: readPin answers from the snapshot's pin levels;
//            bus.audio is the page's sound (WebAudio is on the page)
//   attach   attach(moduleUrl, fn, ...args): a module function such as
//            attachWing(bus, ...), run on the twins' bus and in the worker

import { HardwareBus } from '../bus.mjs';
import { apply, collectClasses, wrap } from './mirror.mjs';

const SNAP_GIVE_UP_MS = 1000;           // a snapshot request with no answer for this long is asked again

const DEVICE_MODULES = ['ble', 'button', 'crickit', 'encoder', 'esp32spi', 'featherwings', 'galactic_unicorn', 'il0373', 'ili9341', 'ir', 'led',
    'lis3dh', 'microphone', 'neopixel', 'rfm69', 'sensors', 'ssd1680', 'switch', 'sx1276', 'touchpad', 'touchscreen', 'adt7410', 'analog', 'efuse', 'dvi_monitor', 'tlv320dac3100', 'usb_devices', 'sd_spi'];

export async function createRemoteBoard({ wasmUrl, entry, options = {}, canvas = null, onStdout, audio = null, network = false, debug = false, safeModeWait = true, jspi = true, fatImage = null, storage = 'board', custom = null }) {
    const worker = new Worker(new URL('./vm-worker.mjs', import.meta.url), { type: 'module' });
    const boardModule = entry.module ? await import(new URL('../../' + entry.module, import.meta.url).href) : null;
    // The twins: the same models, on a bus that never runs.
    const twinBus = new HardwareBus();
    let pinLevels = new Uint8Array(64);
    twinBus.readPin = (pin) => pinLevels[pin] || 0;
    if (audio) twinBus.attachAudio(audio);
    const { withCustomParts } = await import(new URL('../custom/board.mjs', import.meta.url).href);
    const rawDevices = withCustomParts((b, o) => (boardModule ? boardModule.attachBoard(b, o) : {}), custom)(twinBus, { ...(entry.attach || {}), ...options });
    // Classes for objects that turn up only in the worker (an auto-attached Crickit).
    const classes = collectClasses(rawDevices);
    await Promise.all(DEVICE_MODULES.map(async (name) => {
        try {
            const mod = await import(new URL(`../devices/${name}.mjs`, import.meta.url).href);
            for (const v of Object.values(mod)) {
                if (typeof v !== 'function' || !v.prototype || !v.name) continue;
                classes.set(v.name, v.prototype);
                // The classes a model keeps inside it (the Crickit's stepper trackers): from one made with no arguments.
                if (v.length === 0) { try { collectClasses(new v(), classes); } catch { /* needs arguments */ } }
            }
        } catch { /* not every board has every device */ }
    }));

    const pending = new Map();
    // Every message to the worker is numbered; lastWrite is the newest that changed a twin (a call or a set on a
    // device, which runs here at once as well).  The worker takes messages in order, so a snapshot asked for before
    // it shows the device as it was: applied, it put back the old state over the new (a touchscreen's press read
    // as no touch a moment after it was made, then its release missed: custom_builder under Electron 45).  A
    // snapshot's devices and parts are applied only when it was asked for after the latest write.
    let seq = 0, lastWrite = 0;
    const ctx = { reading: false, nextId: 1, results: new WeakMap(), raw: new WeakMap(),
        post: (m) => { lastWrite = ++seq; worker.postMessage(m); } };
    const call = (m) => new Promise((resolve, reject) => { const id = ctx.nextId++; pending.set(id, { resolve, reject }); worker.postMessage({ ...m, id }); });
    const audioIds = new Map();     // the worker's sound ids -> the page's
    const parts = new Map();        // attach ids -> the twin part
    let state = 'idle', frames = 0, snapWaiting = false, snapAskedAt = 0;
    const bleState = { radio: null, others: [], names: {}, events: [] };
    let dbgState = { stopped: false, state: null };

    worker.onmessage = (e) => {
        const m = e.data;
        if (m.t === 'out') onStdout?.(m.text);
        else if (m.t === 'netlog') board.network?.onLog?.(m.line);
        else if (m.t === 'logic') board.onLogic?.(m.d);   // a program's logic-analyzer directive (the page's part)
        else if (m.t === 'reply' || m.t === 'ready') {
            const p = pending.get(m.id);
            if (p) { pending.delete(m.id); if (m.error) p.reject(new Error(m.error)); else p.resolve(m.value); }
        } else if (m.t === 'snap') {
            snapWaiting = false;
            if (m.error) return;            // it failed in the worker (said on the console there): the next frame asks again
            if (m.seq === undefined || m.seq > lastWrite) {        // (else asked before the latest write: stale for the twins)
                ctx.reading = true;
                try {
                    apply(rawDevices, m.devices, classes);
                    for (const [id, data] of Object.entries(m.parts || {})) if (parts.has(Number(id))) apply(parts.get(Number(id)), data, classes);
                } finally { ctx.reading = false; }
            }
            if (m.pins) pinLevels = m.pins;
            if (m.activity) Object.assign(twinBus.activity, m.activity);     // (the wiring view's bus activity)
            if (m.debug) dbgState = m.debug;
            if (m.ble) {
                bleState.radio = { ...m.ble.radio, connections: m.ble.radio.connections?.__map ? new Map(m.ble.radio.connections.__map) : new Map() };
                bleState.others = m.ble.others; bleState.names = m.ble.names;
                bleState.events.push(...m.ble.phoneEvents);
            }
            state = m.state; frames = m.frames;
        } else if (m.t === 'audio' && audio) {
            if (m.op === 'tone') {
                const enabled = audio.enabled;
                audio.enabled = () => m.on && enabled();
                try { audio.tone(...m.args); } finally { audio.enabled = enabled; }
            } else if (m.op === 'play' || m.op === 'playEncoded' || m.op === 'streamOpen') {
                const enabled = audio.enabled;
                audio.enabled = () => m.on && enabled();          // the board's speaker pin, as the worker saw it, and the page's sound switch
                try { audioIds.set(m.id, audio[m.op](...m.args)); } finally { audio.enabled = enabled; }
            } else if (audioIds.has(m.id)) audio[m.op](audioIds.get(m.id), ...(m.args || []));
        }
    };
    worker.onerror = (e) => onStdout?.(`[worker] ${e.message}\n`);

    let offscreen = null;
    if (canvas && canvas.transferControlToOffscreen) offscreen = canvas.transferControlToOffscreen();
    const shown = await new Promise((resolve, reject) => {
        const id = ctx.nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ t: 'init', id, jspi, wasmUrl: new URL(wasmUrl, location.href).href,
            moduleUrl: boardModule ? new URL('../../' + entry.module, import.meta.url).href : null,
            entry: { id: entry.id, speakerEnablePin: entry.speakerEnablePin, attach: entry.attach || {} }, options, safeModeWait, custom: custom || null, fatImage: fatImage || null, storage, audio: Boolean(audio), ble: Boolean(entry.ble), network: Boolean(network), debug: Boolean(debug), canvas: offscreen },
        offscreen ? [offscreen] : []);
    });
    if (canvas && shown?.width) { canvas.style.width = shown.width + 'px'; canvas.style.height = shown.height + 'px'; }

    const devices = wrap(rawDevices, [], ctx);
    const board = {
        remote: true,
        worker,
        devices,
        bus: twinBus,
        get state() { return state; },
        get frameCount() { return frames; },
        /** Ask for a snapshot (the page does each animation frame); one at a time.  A request with
         *  no answer for SNAP_GIVE_UP_MS is let go and asked again: waiting for good froze the
         *  page's view of the board while the program ran on (review finding R56).  (A worker busy
         *  in a long frame answers the requests in turn once it's free.) */
        sync() {
            const now = performance.now();
            if (snapWaiting && now - snapAskedAt < SNAP_GIVE_UP_MS) return;
            snapWaiting = true;
            snapAskedAt = now;
            worker.postMessage({ t: 'snap', seq: ++seq });
        },
        /** The views' update() reads the twins: nothing it does goes to the worker. */
        reading(fn) { ctx.reading = true; try { return fn(); } finally { ctx.reading = false; } },
        // (Awaited, it says when the write fails, the drive full; not awaited, the worker's console line says so.)
        writeFile: (path, data) => { const p = call({ t: 'board', method: 'writeFile', args: [path, data] }); p.catch(() => {}); return p; },
        readFile: (path) => call({ t: 'board', method: 'readFile', args: [path] }),
        codeHasDrive: () => call({ t: 'board', method: 'codeHasDrive', args: [] }),
        hardReset: () => call({ t: 'board', method: 'hardReset', args: [] }),
        analyzer: (op, ...args) => call({ t: 'analyzer', op, args }),
        setDriveShared: (on) => { worker.postMessage({ t: 'board', method: 'setDriveShared', args: [on] }); },
        listFiles: () => call({ t: 'board', method: 'listFiles', args: [] }),
        removeFile: (path) => call({ t: 'board', method: 'removeFile', args: [path] }),
        fatImage: () => call({ t: 'board', method: 'fatImage', args: [] }),
        fatWrites: () => call({ t: 'board', method: 'fatWrites', args: [] }),
        makeDir: (path) => call({ t: 'board', method: 'makeDir', args: [path] }),
        setBudget: (us) => call({ t: 'board', method: 'setBudget', args: [us] }),
        setMemoryUnlimited: (on) => call({ t: 'board', method: 'setMemoryUnlimited', args: [on] }),
        setPower: (usb) => call({ t: 'board', method: 'setPower', args: [usb] }),
        sleepReport: (reset = false) => call({ t: 'board', method: 'sleepReport', args: [reset] }),
        hasDir: (path) => call({ t: 'board', method: 'hasDir', args: [path] }),
        removeTree: (path) => call({ t: 'board', method: 'removeTree', args: [path] }),
        execFile: (path) => { state = 'executing'; worker.postMessage({ t: 'board', method: 'execFile', args: [path] }); },
        exec: (code) => { state = 'executing'; worker.postMessage({ t: 'board', method: 'exec', args: [code] }); },
        ctrlC: () => worker.postMessage({ t: 'board', method: 'ctrlC', args: [] }),
        ctrlD: () => worker.postMessage({ t: 'board', method: 'ctrlD', args: [] }),
        typeInput: (text) => worker.postMessage({ t: 'board', method: 'typeInput', args: [text] }),
        sendLine: (text) => worker.postMessage({ t: 'board', method: 'sendLine', args: [text] }),
        startRepl: () => worker.postMessage({ t: 'board', method: 'startRepl', args: [] }),
        /** A module function given the bus (attachWing, attachI2CPart): run on the twins and in the worker; returns the twin. */
        attach(moduleUrl, fn, mod, ...args) {
            const id = ctx.nextId++;
            worker.postMessage({ t: 'attach', id, moduleUrl, fn, args });
            const twin = mod[fn](twinBus, ...args);
            parts.set(id, twin);
            for (const [name, p] of collectClasses(twin)) classes.set(name, p);
            return wrap(twin, [`#${id}`], ctx);
        },
        /** A property of a model the views can't reach through the proxies (the radio's air): set it in the worker too. */
        setAt(path, key, value) { lastWrite = ++seq; worker.postMessage({ t: 'set', path, key, value }); },
        /** A link between this page's tabs run in the worker, where the models are
         *  (linkIr(devices), linkLoRaAir(radio.air)): path from the devices; returns its unlink. */
        link(moduleUrl, fn, path = [], options = {}) {
            const id = ctx.nextId++;
            worker.postMessage({ t: 'link', id, moduleUrl, fn, path, options });
            return () => worker.postMessage({ t: 'unlink', id });
        },
        /** The debugger in the worker (a debug build, ?debug): js/debugger.mjs's calls; stopped and state from the snapshots, eval answered later. */
        debug: debug ? {
            setBreakpoints: (list) => { worker.postMessage({ t: 'dbg', op: 'setBreakpoints', args: [list] }); },
            resume: (how) => { dbgState = { stopped: false, state: null }; worker.postMessage({ t: 'dbg', op: 'resume', args: [how] }); },
            pause: () => worker.postMessage({ t: 'dbg', op: 'pause', args: [] }),
            stopped: () => dbgState.stopped,
            state: () => dbgState.state,
            eval: (expr) => call({ t: 'dbg', op: 'eval', args: [expr] }),
        } : null,
        /** The network in the worker (Wi-Fi boards): the page's Network card configures it; its log comes back to onLog. */
        network: network ? {
            onLog: null,
            configure: (o) => worker.postMessage({ t: 'net', ...o }),
        } : null,
        /** The Bluetooth card's backend (js/ui/ble-card.mjs) for boards with _bleio: the radio, air and phone are in the worker. */
        ble: entry.ble ? {
            radio: () => bleState.radio,
            others: () => bleState.others,
            nameOf: (id) => bleState.names[id] || bleState.others.find((o) => o.id === id)?.name || null,
            request: (req) => call({ t: 'ble', op: 'request', req }),
            takePhoneEvents: () => bleState.events.splice(0),
            link: () => board.link(new URL('../devices/ble.mjs', import.meta.url).href, 'linkBleAir', ['__ble', 'air']),
            forgetOthers: () => worker.postMessage({ t: 'ble', op: 'forget' }),
        } : null,
        destroy() { worker.terminate(); },
    };
    return board;
}
