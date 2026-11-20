// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/worker/mirror.mjs — keeping the page's copy of the device models in
// step with the worker's (js/worker/vm-worker.mjs runs the VM, the bus and
// the real devices; the page draws them and takes the user's input).
//
//   snapshot(devices)      in the worker: the models' data (no functions, no
//                          bus or air references), typed arrays copied, each
//                          object's class name kept as __c
//   apply(twin, snap, ctx) on the page: the data written into the page's twin
//                          objects (same classes, made by the same attachBoard
//                          on a bus that never runs), so their reading methods
//                          (shown(), rgb(), status()) work on the page
//   wrap(obj, path, ctx)   a proxy for the board views: a method called or a
//                          property set outside ctx.reading (the views'
//                          update(), applying a snapshot) also goes to the
//                          worker, where it reaches the real model
//
// Methods run on the page's twin too, so the page answers at once; the next
// snapshot brings the worker's state either way.

export const SKIP = new Set(['_bus', 'bus', 'air', 'airs', 'links', 'onLog', 'onAnnounce', 'onSend', 'onChange', '_memory', '_exports',
    'context', '_net', 'network', 'audio', '_aud', '_audioFor', 'hostHandlers', 'i2cFallback', '_held', '_hold',
    '_webcam']);     // (_webcam: the camera's frame from the page, sent by its call; not carried back in snapshots)

const isTyped = (v) => ArrayBuffer.isView(v) || v instanceof ArrayBuffer;

export function snapshot(value, seen = new WeakSet(), depth = 0) {
    if (value === null || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
    if (isTyped(value)) return value.slice ? value.slice() : new Uint8Array(value).slice();
    if (seen.has(value) || depth > 8) return undefined;
    seen.add(value);
    if (Array.isArray(value)) return value.map((v) => snapshot(v, seen, depth + 1));
    if (value instanceof Map) return { __map: [...value].map(([k, v]) => [k, snapshot(v, seen, depth + 1)]) };
    if (value instanceof Set) return { __set: [...value].map((v) => snapshot(v, seen, depth + 1)) };
    const out = {};
    const c = value.constructor?.name;
    if (c && c !== 'Object') out.__c = c;
    for (const key of Object.keys(value)) {
        if (SKIP.has(key)) continue;
        const v = value[key];
        if (typeof v === 'function') continue;
        const s = snapshot(v, seen, depth + 1);
        if (s !== undefined) out[key] = s;
    }
    return out;
}

/** classes: name -> prototype, for objects that appear only in the worker (an auto-attached Crickit). */
function revive(data, classes) {
    if (data === null || typeof data !== 'object' || isTyped(data)) return data;
    if (Array.isArray(data)) return data.map((v) => revive(v, classes));
    if (data.__map) return new Map(data.__map.map(([k, v]) => [k, revive(v, classes)]));
    if (data.__set) return new Set(data.__set.map((v) => revive(v, classes)));
    const proto = data.__c && classes.get(data.__c);
    const out = proto ? Object.create(proto) : {};
    for (const [k, v] of Object.entries(data)) if (k !== '__c') out[k] = revive(v, classes);
    return out;
}

export function apply(target, data, classes) {
    for (const [key, v] of Object.entries(data)) {
        if (key === '__c') continue;
        const cur = target[key];
        if (v && typeof v === 'object' && !isTyped(v) && !Array.isArray(v) && !v.__map && !v.__set
            && cur && typeof cur === 'object' && !isTyped(cur) && !Array.isArray(cur) && !(cur instanceof Map) && !(cur instanceof Set)) {
            apply(cur, v, classes);
        } else {
            try { target[key] = revive(v, classes); } catch { /* a getter-only property */ }
        }
    }
}

/** Every class prototype in an object tree (the page's twins), by name. */
export function collectClasses(root, classes = new Map(), seen = new WeakSet()) {
    if (!root || typeof root !== 'object' || isTyped(root) || seen.has(root)) return classes;
    seen.add(root);
    const p = Object.getPrototypeOf(root);
    if (p && p !== Object.prototype && p.constructor?.name) classes.set(p.constructor.name, p);
    for (const key of Object.keys(root)) if (!SKIP.has(key)) collectClasses(root[key], classes, seen);
    return classes;
}

/** Values that can go to the worker (structured clone): functions and DOM objects can't. */
const sendable = (v) => {
    if (typeof v === 'function') return false;
    if (v && typeof v === 'object' && typeof Node !== 'undefined' && v instanceof Node) return false;
    return true;
};

/** ctx: { reading, post(message), results: WeakMap(local result -> call id), nextId } */
export function wrap(obj, path, ctx, cache = new WeakMap()) {
    if (!obj || typeof obj !== 'object' || isTyped(obj) || obj instanceof Map || obj instanceof Set) return obj;
    if (cache.has(obj)) return cache.get(obj);
    const proxy = new Proxy(obj, {
        get(target, key, receiver) {
            const v = Reflect.get(target, key, target);
            if (typeof key === 'symbol') return v;
            if (typeof v === 'function' && key !== 'constructor') {
                return (...args) => {
                    let id = null;
                    if (!ctx.reading && args.every(sendable)) {
                        id = ctx.nextId++;
                        ctx.post({ t: 'call', path, method: key, args, id });
                    }
                    const r = v.apply(target, args);
                    if (id !== null && r && typeof r === 'object') ctx.results.set(r, id);
                    return wrap(r, [...path, `#${id}`], ctx, cache);
                };
            }
            if (v && typeof v === 'object' && !SKIP.has(key)) return wrap(v, [...path, key], ctx, cache);
            return v;
        },
        set(target, key, value) {
            const raw = value && typeof value === 'object' && ctx.raw.has(value) ? ctx.raw.get(value) : value;
            target[key] = raw;
            if (!ctx.reading && typeof key === 'string') {
                if (raw && typeof raw === 'object' && ctx.results.has(raw)) ctx.post({ t: 'set', path, key, ref: ctx.results.get(raw) });
                else if (sendable(raw) && (raw === null || typeof raw !== 'object' || isTyped(raw))) ctx.post({ t: 'set', path, key, value: raw });
            }
            return true;
        },
    });
    cache.set(obj, proxy);
    ctx.raw.set(proxy, obj);
    return proxy;
}

/** In the worker: the object at a path ("#12" is the result of call 12). */
export function resolve(root, path, results) {
    let o = root;
    for (const key of path) {
        if (o === undefined || o === null) return undefined;
        o = key.startsWith('#') ? results.get(Number(key.slice(1))) : o[key];
    }
    return o;
}
