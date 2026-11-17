// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/net/standins.mjs — the network bridge's backend for running the Learning Guides offline:
// stand-ins for the web services their code calls, answered here, with no network at all.
//
//   * The program writes a real HTTP request to its socket (adafruit_requests runs unchanged; an
//     HTTPS one arrives as plain HTTP with tls set, as with the fetch() backend); a stand-in answers
//     it with what the real service would send, in the shape the guide's code reads.
//   * Each stand-in checks what the real service checks (an API key, a bearer token) and answers as
//     it would without them (401), so a guide's settings.toml is exercised too.
//   * A host with no stand-in doesn't resolve, as on a network without it (ENOTFOUND): the log names
//     it, so a missing stand-in is easy to see.
//   * Every request is logged: [net] stand-in GET www.adafruit.com/api/quotes.php -> 200.
//
// The answers are made up (the quotes are this file's own words, the weather invented), but their
// fields and types are the real services' (as the guides' code and the services' documentation
// have them).  To add one: a { name, hosts, guide, handle(req, state) } in STANDINS below.

const enc = new TextEncoder(), dec = new TextDecoder();

const json = (status, value, headers = {}) => ({ status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(value) });
const STATUS = { 200: 'OK', 201: 'Created', 400: 'Bad Request', 401: 'Unauthorized', 404: 'Not Found', 405: 'Method Not Allowed' };

const QUOTES = [
    { text: 'A circuit is only finished when someone else can build it from your notes.', author: 'Stand-in, Workshop Sayings' },
    { text: 'Measure the voltage before you trust the schematic.', author: 'Stand-in, Workshop Sayings' },
    { text: 'The best debugger is a second LED.', author: 'Stand-in, Workshop Sayings' },
    { text: 'Every project starts as a blink.', author: 'Stand-in, Workshop Sayings' },
];

export const STANDINS = [
    {
        name: 'Adafruit quotes',
        hosts: ['www.adafruit.com', 'adafruit.com'],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_Requests',
        handle(req, state) {
            if (req.path.split('?')[0] !== '/api/quotes.php') return null;
            state.quote = ((state.quote ?? -1) + 1) % QUOTES.length;
            return json(200, [QUOTES[state.quote]]);       // the real one is a list of one
        },
    },
    {
        name: 'OpenWeatherMap current weather',
        hosts: ['api.openweathermap.org'],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_JSON_Feed',
        handle(req) {
            if (req.path.split('?')[0] !== '/data/2.5/weather') return null;
            const q = req.query;
            if (!q.appid) return json(401, { cod: 401, message: 'Invalid API key. Please see https://openweathermap.org/faq#error401 for more info.' });
            const city = (q.q || 'Manhattan,US').split(',')[0].trim() || 'Manhattan';
            return json(200, {
                coord: { lon: -73.9663, lat: 40.7834 },
                weather: [{ id: 803, main: 'Clouds', description: 'broken clouds', icon: '04d' }],
                base: 'stations',
                main: { temp: 285.37, feels_like: 284.62, temp_min: 283.71, temp_max: 286.48, pressure: 1016, humidity: 72 },
                visibility: 10000,
                wind: { speed: 4.63, deg: 250 },
                clouds: { all: 75 },
                dt: 1763300000,
                sys: { type: 2, id: 2039034, country: 'US', sunrise: 1763292000, sunset: 1763328000 },
                timezone: -18000,
                id: 5125771,
                name: city,
                cod: 200,
            });
        },
    },
    {
        name: 'Twitter (X) API v2, recent search',
        hosts: ['api.twitter.com', 'api.x.com'],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_Twitter_Feed',
        handle(req, state) {
            if (req.path.split('?')[0] !== '/2/tweets/search/recent') return null;
            const auth = req.header('authorization') || '';
            if (!/^Bearer \S+/.test(auth) || /Bearer None$/.test(auth)) {
                return json(401, { title: 'Unauthorized', type: 'about:blank', status: 401, detail: 'Unauthorized' });
            }
            state.tweet = (state.tweet || 0) + 1;            // a new one each time: the guide prints it when its id changes
            const n = state.tweet;
            return json(200, {
                data: [{
                    id: String(1860000000000000000n + BigInt(n)),
                    edit_history_tweet_ids: [String(1860000000000000000n + BigInt(n))],
                    created_at: new Date(Date.UTC(2026, 10, 16, 12, n % 60, 0)).toISOString(),
                    text: `NEW GUIDE: a stand-in guide, number ${n} (an offline answer from the simulator)`,
                }],
                meta: { newest_id: String(1860000000000000000n + BigInt(n)), oldest_id: String(1860000000000000000n + BigInt(n)), result_count: 1 },
            });
        },
    },
];

/** The stand-in for a host name, if there is one. */
export function standinFor(host, standins = STANDINS) {
    const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
    return standins.find((s) => s.hosts.includes(h)) || null;
}

function parseRequest(bytes) {
    const text = dec.decode(bytes);
    const end = text.indexOf('\r\n\r\n');
    if (end < 0) return null;
    const [start, ...lines] = text.slice(0, end).split('\r\n');
    const [method, path = '/'] = start.split(' ');
    const headers = {};
    for (const l of lines) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
    const length = Number(headers['content-length'] || 0);
    const bodyStart = enc.encode(text.slice(0, end + 4)).length;
    if (bytes.length < bodyStart + length) return null;
    const body = bytes.subarray(bodyStart, bodyStart + length);
    const query = {};
    const qs = path.split('?')[1] || '';
    for (const part of qs.split('&')) {
        if (!part) continue;
        const i = part.indexOf('=');
        const k = decodeURIComponent((i < 0 ? part : part.slice(0, i)).replace(/\+/g, ' '));
        query[k] = i < 0 ? '' : decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
    }
    return { method, path, headers, body, query, header: (name) => headers[name.toLowerCase()], text: () => dec.decode(body) };
}

function responseBytes({ status, headers = {}, body = '' }) {
    const b = typeof body === 'string' ? enc.encode(body) : body;
    const head = `HTTP/1.1 ${status} ${STATUS[status] || 'OK'}\r\n` +
        Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('') +
        `Content-Length: ${b.length}\r\nConnection: close\r\n\r\n`;
    const h = enc.encode(head);
    const out = new Uint8Array(h.length + b.length);
    out.set(h); out.set(b, h.length);
    return out;
}

/**
 * The backend.  options: standins (the list, STANDINS by default), log(line) (each request), and
 * state (the stand-ins' memory across requests: the next quote, a feed's values; kept per backend).
 */
export function standinsBackend({ standins = STANDINS, log = null, state = {} } = {}) {
    const say = (line) => { try { log?.(`[net] stand-in ${line}`); } catch { /* a log that throws */ } };
    return {
        name: 'standins',
        state,
        resolve: async (host) => {
            if (standinFor(host, standins)) return ['203.0.113.10'];     // (TEST-NET-3: an address no one has)
            say(`no stand-in for ${host}: it doesn't resolve`);
            throw Object.assign(new Error(`no stand-in for ${host}`), { code: 'ENOTFOUND' });
        },
        open: async ({ kind, host, port, tls, serverName }, ev) => {
            const service = standinFor(serverName || host, standins);
            if (kind !== 'tcp' || !service) { setTimeout(() => ev.failed(service ? 'EHOSTUNREACH' : 'ECONNREFUSED'), 0); return null; }
            setTimeout(() => ev.opened(null), 0);
            let pending = new Uint8Array(0), done = false;
            const answer = () => {
                if (done) return;
                const req = parseRequest(pending);
                if (!req) return;
                done = true;
                const hostName = (req.header('host') || serverName || host).replace(/:\d+$/, '');
                let res;
                try {
                    res = service.handle(req, state[service.name] ??= {}) || json(404, { error: 'not found', path: req.path });
                } catch (e) {
                    res = json(500, { error: String(e?.message || e) });
                }
                say(`${req.method} ${hostName}${req.path.split('?')[0]} -> ${res.status} (${service.name}${tls ? ', https' : ''})`);
                setTimeout(() => { ev.data(responseBytes(res)); ev.closed(); }, 0);
            };
            return {
                write: (bytes) => {
                    const n = new Uint8Array(pending.length + bytes.length); n.set(pending); n.set(bytes, pending.length); pending = n;
                    const start = dec.decode(pending.subarray(0, 16));
                    if (start.length >= 4 && !/^[A-Z]{3,7}( |$)/.test(start)) { done = true; say(`${host}:${port}: not HTTP (no stand-in speaks it yet)`); ev.failed('ECONNREFUSED'); return; }
                    answer();
                },
                close: () => { done = true; },
            };
        },
    };
}
