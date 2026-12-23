// js/custom/board.mjs — a custom board: a base board with parts wired to its pins, as on a breadboard.
// The firmware stays the base board's (its `board` names are compiled in), so a program uses the base
// board's pin names; the parts are device models (js/custom/parts.mjs) on the bus.  A JSON file is the
// board:
//   { "format": "cpwasm-custom-board/1", "name": "Encoder test", "base": "raspberry_pi_pico2_w",
//     "parts": [ { "type": "rotary_encoder", "pins": { "a": "GP10", "b": "GP11", "button": "GP12" } },
//                { "type": "si7021", "address": "0x40", "i2c": { "scl": "GP5", "sda": "GP4" } },
//                { "type": "neopixel_strip", "pins": { "data": "GP16" }, "options": { "count": 12 } } ] }
// Pins are the base board's names (GP10, board.GP10, A0) or the chip's (GPIO10, PA02).  An I2C part is
// on the board's own I2C bus (board.SCL/SDA) unless it names its pins; an SPI part on the board's SPI
// bus (board.SCK).  readCustomBoard checks it all (the pins exist, none is used twice except a bus's
// shared lines, no two parts at one I2C address) and says every problem at once.
import { PARTS, roleOf } from './parts.mjs';
import TABLES from '../boards/pin-tables.json' with { type: 'json' };
import { wiringFor } from '../ui/wiring-view.mjs';

// The pins the base board's own parts use (its wiring description: the MagTag's e-paper and buttons, a
// Pico's Wi-Fi chip), pin -> { part, signal, i2c: one of the board's own I2C bus lines }; the groups
// that are free pins for parts (headers, STEMMA ports) left out.
export const FREE_GROUP = /header|for parts of your own|stemma ports|as guides wire them|wing pins/i;
export function baseBoardUses(base) {
    const uses = new Map();
    for (const g of wiringFor(base, {})?.groups || []) {
        if (FREE_GROUP.test(g.part)) continue;
        for (const [signal, pin, kind] of g.signals) if (Number.isInteger(pin) && !uses.has(pin)) uses.set(pin, { part: g.part, signal, i2c: g.bus === 'i2c' && kind === 'bus' });
    }
    return uses;
}

export const FORMAT = 'cpwasm-custom-board/1';
export { PARTS };

/** A pin name on a base board: its number, or null. */
export function resolvePin(name, base, tables = TABLES) {
    const b = tables.boards[base];
    if (!b || typeof name !== 'string') return Number.isInteger(name) ? name : null;
    const n = name.trim().replace(/^board\./, '').replace(/^microcontroller\.pin\./, '');
    if (b.pins[n] !== undefined) return b.pins[n];
    const chip = tables.chips[b.chip] || {};
    return chip[n] ?? null;
}

const parseAddress = (a) => (typeof a === 'number' ? a : typeof a === 'string' && /^(0x[0-9a-f]+|\d+)$/i.test(a.trim()) ? Number(a.trim()) : NaN);

/**
 * Read and check a custom board (an object or its JSON).  Returns { ok, board, errors, warnings }:
 * board is the normalized form (each part with its id, gpio numbers, options with defaults, I2C
 * address and bus) that attachCustomParts takes.
 */
export function readCustomBoard(input, { tables = TABLES, knownBases = null } = {}) {
    const errors = [], warnings = [];
    let cb = input;
    if (typeof input === 'string') {
        try { cb = JSON.parse(input); } catch (e) { return { ok: false, board: null, errors: [`not JSON: ${e.message}`], warnings }; }
    }
    if (!cb || typeof cb !== 'object') return { ok: false, board: null, errors: ['a custom board is a JSON object'], warnings };
    if (cb.format !== FORMAT) errors.push(`format: "${cb.format}" isn't "${FORMAT}"`);
    const name = typeof cb.name === 'string' ? cb.name.trim() : '';
    if (!name || name.length > 40) errors.push('name: 1 to 40 characters');
    const base = cb.base;
    if (!tables.boards[base] || (knownBases && !knownBases.includes(base))) {
        errors.push(`base: "${base}" isn't a simulated board (${Object.keys(tables.boards).join(', ')})`);
        return { ok: false, board: null, errors, warnings };
    }
    const board = { format: FORMAT, name, base, parts: [] };
    // A part on a pin the base board's own parts use: said (a warning: sharing one, such as its LED's
    // pin, can be meant); one of the board's own I2C lines is for I2C parts.
    const uses = baseBoardUses(base);
    const sharesBase = (pin, who, i2cLine = false) => {
        const u = pin === null ? null : uses.get(pin);
        if (!u || (i2cLine && u.i2c)) return;
        warnings.push(`${who}: pin ${pin} is ${base}'s ${u.signal} (${u.part}); the part shares it with the board's own`);
    };
    const used = new Map();            // pin -> "id.role", for clashes
    const sharedBus = new Map();       // pin -> 'scl' | 'sda' | 'sck' (a bus line parts may share)
    const addresses = new Map();       // `${scl}:${address}` -> id
    const ids = new Set();
    const pinOf = (where, nameOrPin) => {
        const p = resolvePin(nameOrPin, base, tables);
        if (p === null) errors.push(`${where}: no pin "${nameOrPin}" on ${base} (its board names, or the chip's: GPIO10)`);
        return p;
    };
    const claim = (pin, who, busLine = null) => {
        if (pin === null) return;
        if (busLine && sharedBus.get(pin) === busLine) return;              // another part on the same bus
        if (used.has(pin)) { errors.push(`${who}: pin ${pin} is already ${used.get(pin)}'s`); return; }
        used.set(pin, who);
        if (busLine) sharedBus.set(pin, busLine);
    };
    (Array.isArray(cb.parts) ? cb.parts : (errors.push('parts: a list'), [])).forEach((p, i) => {
        const d = PARTS[p?.type];
        const id = typeof p?.id === 'string' && p.id ? p.id : `${p?.type}-${i + 1}`;
        if (!d) { errors.push(`parts[${i}]: no part type "${p?.type}" (${Object.keys(PARTS).join(', ')})`); return; }
        if (ids.has(id)) errors.push(`${id}: the id is used twice`);
        ids.add(id);
        const gpio = {}, pins = p.pins || {};
        for (const role of Object.keys(pins)) if (!(role in d.pins)) errors.push(`${id}: ${p.type} has no pin "${role}" (${Object.keys(d.pins).join(', ') || 'none'})`);
        for (const [role, spec] of Object.entries(d.pins)) {
            const { optional } = roleOf(spec);
            if (pins[role] === undefined || pins[role] === null) { if (!optional) errors.push(`${id}: needs its "${role}" pin`); continue; }
            gpio[role] = pinOf(`${id}.${role}`, pins[role]);
            claim(gpio[role], `${id}.${role}`);
            sharesBase(gpio[role], `${id}.${role}`);
        }
        const options = { ...d.options };
        for (const [k, v] of Object.entries(p.options || {})) {
            if (!(k in d.options)) errors.push(`${id}: ${p.type} has no option "${k}" (${Object.keys(d.options).join(', ') || 'none'})`);
            else options[k] = v;
        }
        const part = { id, type: p.type, pins: { ...pins }, gpio, options, address: null, scl: null, sck: null, i2c: p.i2c ? { ...p.i2c } : null };
        if (d.bus === 'i2c') {
            const address = p.address === undefined ? d.address : parseAddress(p.address);
            if (!Number.isInteger(address) || address < 0x08 || address > 0x77) errors.push(`${id}: I2C address "${p.address}" isn't 0x08-0x77`);
            else if (!d.addresses.includes(address)) errors.push(`${id}: a ${p.type} can be at ${d.addresses.map((a) => '0x' + a.toString(16)).join(' or ')}, not 0x${address.toString(16)}`);
            part.address = address;
            const lines = p.i2c || {};
            const scl = lines.scl !== undefined ? pinOf(`${id}.i2c.scl`, lines.scl) : resolvePin('SCL', base, tables);
            const sda = lines.sda !== undefined ? pinOf(`${id}.i2c.sda`, lines.sda) : resolvePin('SDA', base, tables);
            if (scl === null && lines.scl === undefined) warnings.push(`${id}: ${base} has no board.SCL; it answers on any I2C bus (give "i2c": {"scl", "sda"} for one)`);
            claim(scl, `${id}.i2c.scl`, 'scl'); claim(sda, `${id}.i2c.sda`, 'sda');
            sharesBase(scl, `${id}.i2c.scl`, true); sharesBase(sda, `${id}.i2c.sda`, true);
            part.scl = scl;
            const key = `${scl}:${address}`;
            if (Number.isInteger(address) && addresses.has(key)) errors.push(`${id}: I2C address 0x${address.toString(16)} is already ${addresses.get(key)}'s on that bus`);
            else addresses.set(key, id);
        } else if (d.bus === 'spi') {
            const sck = resolvePin('SCK', base, tables);
            if (sck === null) warnings.push(`${id}: ${base} has no board.SCK; the part takes any SPI bus`);
            part.sck = sck;
        }
        board.parts.push(part);
    });
    return { ok: errors.length === 0, board: errors.length ? null : board, errors, warnings };
}

/** A checked custom board's parts as wiring groups (js/ui/wiring-view.mjs), after the base board's:
 *  the wiring view draws them and the logic analyzer's probes name their pins. */
export function customWiringGroups(board) {
    const kindOf = (type, role, spec) => {
        const k = roleOf(spec).kind;
        if (k === 'analog') return 'an';
        if (type === 'led') return 'out';
        if (type === 'neopixel_strip') return 'bus';
        return 'in';
    };
    return board.parts.map((p) => {
        const d = PARTS[p.type];
        const signals = Object.entries(d.pins).filter(([role]) => p.gpio[role] !== undefined && p.gpio[role] !== null)
            .map(([role, spec]) => [`${role} · ${p.pins[role]}`, p.gpio[role], kindOf(p.type, role, spec)]);
        const g = { side: 'right', part: `${p.id} (${p.type}${p.address !== null ? `, I2C 0x${p.address.toString(16)}` : ''})`, signals, custom: true };
        if (d.bus === 'i2c' && p.scl !== null) {
            const sda = resolvePin(p.i2c?.sda ?? 'SDA', board.base);
            g.bus = 'i2c';
            signals.push([`SCL · ${p.i2c?.scl ?? 'SCL'}`, p.scl, 'bus']);
            if (sda !== null) signals.push([`SDA · ${p.i2c?.sda ?? 'SDA'}`, sda, 'bus']);
        }
        return g;
    }).filter((g) => g.signals.length);
}

/** Wire a checked custom board's parts onto a bus (after the base board's own); { devices: { id: device }, warnings }. */
export function attachCustomParts(bus, board) {
    const devices = {}, warnings = [];
    for (const p of board.parts) {
        const d = PARTS[p.type];
        const taken = bus.i2cDevices?.get(p.address) || (p.scl !== null && bus.i2cDevices?.get(`${p.scl}:${p.address}`));
        if (d.bus === 'i2c' && taken) warnings.push(`${p.id}: the base board already has a device at 0x${p.address.toString(16)} on that bus; the part answers instead`);
        devices[p.id] = d.attach(bus, p.gpio, p.options, { address: p.address, scl: p.scl, sck: p.sck });
    }
    return { devices, warnings };
}

/** A board's attach function with a custom board's parts after it, as devices.custom (the page, its
 *  worker and the worker's twins all wire a board this way, so their device trees match). */
export function withCustomParts(attach, custom) {
    if (!custom) return attach;
    return (bus, options) => {
        const devices = attach(bus, options) || {};
        devices.custom = attachCustomParts(bus, custom).devices;
        return devices;
    };
}

// A custom board in a link (?custom=): its JSON, deflated, base64url.
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
export async function encodeCustomBoard(cb) { return b64url(await pipe(new TextEncoder().encode(JSON.stringify(cb)), new CompressionStream('deflate-raw'))); }
export async function decodeCustomBoard(text) { return JSON.parse(new TextDecoder().decode(await pipe(unb64url(text), new DecompressionStream('deflate-raw')))); }
