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

// The IoT hub the provisioning stand-in assigns devices to (and the hub stand-in answers as).
export const AZURE_HUB = 'circuitpython-standin.azure-devices.net';

// A picture as a BMP (bottom-up rows): a soft two-colour gradient with a frame, its colours from the
// seed (a url), so different pictures differ.  16 bits: RGB565 with BI_BITFIELDS masks; 24 bits: BGR.
export function standinBmp(w, h, bits, seed = '') {
    let x = 2166136261;
    for (const c of seed) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0;
    const c1 = [64 + (x & 127), 64 + ((x >> 7) & 127), 96 + ((x >> 14) & 127)], c2 = [255 - c1[2], 200 - (c1[0] >> 1), 255 - c1[1]];
    const rowBytes = Math.ceil((w * bits / 8) / 4) * 4, extra = bits === 16 ? 12 : 0;
    const off = 14 + 40 + extra, size = off + rowBytes * h, buf = new Uint8Array(size), v = new DataView(buf.buffer);
    buf[0] = 0x42; buf[1] = 0x4D; v.setUint32(2, size, true); v.setUint32(10, off, true);
    v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, bits, true);
    v.setUint32(30, bits === 16 ? 3 : 0, true); v.setUint32(34, rowBytes * h, true); v.setInt32(38, 2835, true); v.setInt32(42, 2835, true);
    if (bits === 16) { v.setUint32(54, 0xF800, true); v.setUint32(58, 0x07E0, true); v.setUint32(62, 0x001F, true); }
    for (let row = 0; row < h; row++) {
        const y = h - 1 - row, base = off + row * rowBytes;
        for (let col = 0; col < w; col++) {
            const t = (col / Math.max(1, w - 1) + y / Math.max(1, h - 1)) / 2, edge = col < 3 || y < 3 || col >= w - 3 || y >= h - 3;
            const [r, g, b] = edge ? [255, 255, 255] : c1.map((a, i) => Math.round(a + (c2[i] - a) * t));
            if (bits === 16) v.setUint16(base + col * 2, ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3), true);
            else { buf[base + col * 3] = b; buf[base + col * 3 + 1] = g; buf[base + col * 3 + 2] = r; }
        }
    }
    return buf;
}

// Adafruit IO's time service: strftime (fmt, as the service's), seconds, struct; tz an IANA name.
function ioTime(kind, q) {
    const tz = q.tz || 'Etc/UTC';
    let zoneOk = true;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { zoneOk = false; }
    if (!zoneOk) return { status: 422, headers: { 'Content-Type': 'text/plain' }, body: `"${tz}" is not a valid time zone` };
    const now = new Date();
    const part = (opts) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', ...opts }).formatToParts(now).map((p) => [p.type, p.value]));
    const p = part({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'long', timeZoneName: 'short' });
    const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    const offMin = Math.round((local - Math.floor(now.getTime() / 1000) * 1000) / 60000);
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const off = `${offMin < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offMin) / 60))}${pad(Math.abs(offMin) % 60)}`;
    const yday = Math.floor((Date.UTC(+p.year, +p.month - 1, +p.day) - Date.UTC(+p.year, 0, 1)) / 86400000) + 1;
    const wdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const wd = wdays.indexOf(p.weekday), hour = +p.hour;
    const codes = { Y: p.year, y: p.year.slice(2), m: p.month, d: p.day, e: String(+p.day).padStart(2, ' '), H: p.hour, I: pad(hour % 12 || 12),
        M: p.minute, S: p.second, L: pad(now.getMilliseconds(), 3), j: pad(yday, 3), u: String(wd === 0 ? 7 : wd), w: String(wd),
        a: wdays[wd].slice(0, 3), A: wdays[wd], b: months[+p.month - 1].slice(0, 3), B: months[+p.month - 1], p: hour < 12 ? 'AM' : 'PM',
        z: off, Z: p.timeZoneName, s: String(Math.floor(now.getTime() / 1000)), '%': '%' };
    const text = (body) => ({ status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body });
    if (kind === 'strftime') return text(String(q.fmt || '%Y-%m-%d %H:%M:%S %Z').replace(/%([A-Za-z%])/g, (m, c) => codes[c] ?? m));
    if (kind === 'seconds') return text(codes.s);
    if (kind === 'struct') return json(200, { year: +p.year, mon: +p.month, mday: +p.day, hour, min: +p.minute, sec: +p.second, wday: wd, yday, isdst: null });
    return json(404, { error: 'not found - API documentation can be found at https://io.adafruit.com/api/docs' });
}

// The computer's own time in an IANA zone: ISO text with microseconds and offset, its parts.
function zoneTime(zone) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { return null; }
    const now = new Date();
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', timeZoneName: 'short' }).formatToParts(now).map((x) => [x.type, x.value]));
    const unix = Math.floor(now.getTime() / 1000);
    const offsetMin = Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - unix * 1000) / 60000);
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const offset = `${offsetMin < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offsetMin) / 60))}:${pad(Math.abs(offsetMin) % 60)}`;
    const yday = Math.floor((Date.UTC(+p.year, +p.month - 1, +p.day) - Date.UTC(+p.year, 0, 1)) / 86400000) + 1;
    const wday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    return { zone, abbr: p.timeZoneName, unix, offsetMin, offset, yday, wday, week: Math.ceil(yday / 7),
        iso: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.${pad(now.getMilliseconds(), 3)}000${offset}` };
}

// Adafruit IO over MQTT (adafruit_io's IO_MQTT, adafruit_minimqtt): the username and key at connect;
// a publish to {user}/feeds/{key} (or /f/, /json) records the value in the same feeds the HTTP API
// keeps, and goes to the topic's subscribers (IO echoes it); {key}/get answers with the last value;
// time/... topics answer with the time when subscribed.
const IO_MQTT = {
    connect({ username, password }) { return username && password ? 0 : 5; },
    subscribed(filter) {
        if (filter === 'time/seconds') return [{ topic: filter, payload: String(Math.floor(Date.now() / 1000)) }];
        if (filter === 'time/millis') return [{ topic: filter, payload: String(Date.now()) }];
        if (filter === 'time/ISO-8601') return [{ topic: filter, payload: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }];
        return [];
    },
    publish({ topic, payload }, session, state, say) {
        const m = /^([^/]+)\/(?:feeds|f)\/([^/]+?)(\/json|\/get)?$/.exec(topic);
        if (!m) return [];
        const [, user, raw, suffix] = m;
        const key = raw.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '');
        const u = ((state.users ??= {})[user] ??= { feeds: {}, nextId: 1 });
        const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
        const f = (u.feeds[key] ??= { id: u.nextId++, key, name: raw, description: '', license: null, unit_type: null, unit_symbol: null, history: true,
            visibility: 'private', status: 'online', enabled: true, last_value: null, created_at: now, updated_at: now, data: [] });
        if (suffix === '/get') return f.data.length ? [{ topic: `${user}/feeds/${key}`, payload: f.data[f.data.length - 1].value }] : [];
        const value = suffix === '/json' ? (() => { try { return String(JSON.parse(payload).value); } catch { return payload; } })() : payload;
        f.data.push({ id: `0F${String(Date.now()).slice(-8)}${String(f.data.length).padStart(4, '0')}`, value, created_at: now, epoch: Math.floor(Date.now() / 1000) });
        f.last_value = value; f.updated_at = now;
        say(`Adafruit IO over MQTT: ${user}/feeds/${key} <- ${value.slice(0, 60)}`);
        return [{ topic, payload }];
    },
};

export const STANDINS = [
    {
        name: 'Adafruit quotes',
        hosts: ['www.adafruit.com', 'adafruit.com'],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_Requests',
        handle(req, state) {
            if (req.path.split('?')[0] === '/api/products') {           // (PyPortal_NewNewNew: format=micro, new=1, random=1)
                return json(200, [{ id: 9999, name: 'A Stand-in Breakout Board - STEMMA QT', url: 'https://www.adafruit.com/product/9999',
                    image: 'https://cdn-shop.adafruit.com/970x728/9999-00.jpg', price: '4.95' }]);
            }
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
            const path = req.path.split('?')[0], q = req.query;
            if (!['/data/2.5/weather', '/data/2.5/forecast', '/data/2.5/onecall', '/data/3.0/onecall', '/geo/1.0/direct', '/geo/1.0/reverse'].includes(path)) return null;
            if (!q.appid) return json(401, { cod: 401, message: 'Invalid API key. Please see https://openweathermap.org/faq#error401 for more info.' });
            const now = Math.floor(Date.now() / 1000), tz = -18000, lat = Number(q.lat) || 40.7834, lon = Number(q.lon) || -73.9663;
            const icons = ['01d', '02d', '03d', '04d', '10d', '09d', '13d', '50d'], mains = ['Clear', 'Clouds', 'Clouds', 'Clouds', 'Rain', 'Rain', 'Snow', 'Mist'];
            const sky = (i) => [{ id: 800 + i, main: mains[i % 8], description: mains[i % 8].toLowerCase(), icon: icons[i % 8] }];
            // Geocoding: no true, false or null in it (the MagTag weather guides read it with eval()).
            if (path === '/geo/1.0/direct') return json(200, [{ name: (q.q || 'New York').split(',')[0], lat: 40.7128, lon: -74.006, country: 'US', state: 'New York' }]);
            if (path === '/geo/1.0/reverse') return json(200, [{ name: 'New York', lat, lon, country: 'US', state: 'New York' }]);
            if (path === '/data/2.5/forecast') {      // five days in three-hour steps: cnt 40, as the guide checks
                return json(200, { cod: '200', message: 0, cnt: 40, list: [...Array(40).keys()].map((i) => {
                    const dt = Math.floor(now / 10800) * 10800 + (i + 1) * 10800, t = 283 + 4 * Math.sin(i * Math.PI / 4);
                    return { dt, main: { temp: +t.toFixed(2), feels_like: +(t - 1).toFixed(2), temp_min: +(t - 1.5).toFixed(2), temp_max: +(t + 1.5).toFixed(2), pressure: 1016, humidity: 70 },
                        weather: sky(Math.floor(i / 8)), clouds: { all: 40 }, wind: { speed: 4.1, deg: 250 }, dt_txt: new Date(dt * 1000).toISOString().slice(0, 19).replace('T', ' ') };
                }), city: { id: 5128581, name: 'New York', coord: { lat, lon }, country: 'US', population: 8175133, timezone: tz, sunrise: now - 30000, sunset: now + 6000 } });
            }
            if (path.endsWith('/onecall')) {          // (2.5's One Call was retired for 3.0: both answered, as the guide asks 2.5)
                const day = Math.floor((now + tz) / 86400) * 86400 - tz + 43200;
                return json(200, { lat, lon, timezone: 'America/New_York', timezone_offset: tz,
                    current: { dt: now, sunrise: day - 18000, sunset: day + 17000, temp: 285.4, feels_like: 284.6, pressure: 1016, humidity: 72, wind_speed: 4.6, weather: sky(1) },
                    daily: [...Array(8).keys()].map((i) => ({ dt: day + i * 86400, sunrise: day + i * 86400 - 18000, sunset: day + i * 86400 + 17000,
                        temp: { day: +(285 + 2 * Math.sin(i)).toFixed(2), min: 280.1, max: +(288 + Math.sin(i)).toFixed(2), night: 281.2, eve: 284.3, morn: 280.9 },
                        humidity: 65, wind_speed: 5.2, wind_deg: 240, weather: sky(i), clouds: 40, pop: 0.2, uvi: 2.1 })) });
            }
            const city = (q.q || 'Manhattan,US').split(',')[0].trim() || 'Manhattan';
            return json(200, {
                coord: { lon: -73.9663, lat: 40.7834 },
                weather: [{ id: 803, main: 'Clouds', description: 'broken clouds', icon: '04d' }],
                base: 'stations',
                main: { temp: 285.37, feels_like: 284.62, temp_min: 283.71, temp_max: 286.48, pressure: 1016, humidity: 72 },
                visibility: 10000,
                wind: { speed: 4.63, deg: 250 },
                clouds: { all: 75 },
                dt: now,
                sys: { type: 2, id: 2039034, country: 'US', sunrise: now - 30000, sunset: now + 6000 },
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
            if (req.path.split('?')[0] === '/1.1/statuses/user_timeline.json') {
                // (Twitter's v1.1 API, which MagTag_Twitter calls, has been retired: answered as the guide expects.)
                if (!/^Bearer \S+/.test(req.header('authorization') || '')) return json(401, { errors: [{ code: 89, message: 'Invalid or expired token.' }] });
                const name = req.query.screen_name || 'adafruit', text = 'New Learn Guide! A stand-in tweet, from the simulator.';
                return json(200, [{ created_at: new Date().toUTCString().replace(/,/, ''), id_str: '1790000000000000000', text, full_text: text, user: { name: 'Adafruit Industries', screen_name: name } }]);
            }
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
    {
        name: 'Adafruit IO (HTTP API v2)',
        hosts: ['io.adafruit.com'],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_Adafruit_IO',
        // Feeds and their data, per username, kept for the backend's life: a feed made is found
        // again, data sent reads back (data/last, data?limit=).  Data sent to a feed that doesn't
        // exist makes it, as the real service does.
        mqtt: IO_MQTT,                                       // (port 1883 or 8883: MQTT; else the HTTP API)
        handle(req, state, all) {
            if (req.path.split('?')[0] === '/api/v2/stats') {          // the service's public figures (PyPortal_AdafruitIO)
                return json(200, { io_plus: { io_plus_subscriptions: 4821 }, users: { users_active_30_days: 23517, users_total: 412093 },
                    data: { data_points_last_minute: 61234, data_points_total: 9876543210 } });
            }
            const m = req.path.split('?')[0].match(/^\/api\/v2\/([^/]+)\/(.+)$/);
            if (!m) return null;
            const [, user, rest] = m;
            // The key, as the header or (adafruit_portalbase's time) the query's x-aio-key, as the real service takes it.
            if (!req.header('x-aio-key') && !req.query['x-aio-key'] && !req.query['X-AIO-Key']) return json(401, { error: 'request failed - Missing API key: send the X-AIO-Key header' });
            const u = ((state.users ??= {})[user] ??= { feeds: {}, nextId: 1 });
            const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
            const keyOf = (name) => String(name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
            const make = (name, more = {}) => {
                const key = keyOf(name);
                return (u.feeds[key] ??= { id: u.nextId++, key, name: String(name), description: more.description || '', license: more.license || null,
                    unit_type: null, unit_symbol: null, history: true, visibility: 'private', status: 'online', enabled: true,
                    last_value: null, created_at: now(), updated_at: now(), data: [] });
            };
            const feedJson = (f) => { const { data, ...rest2 } = f; return rest2; };
            const datum = (f, d) => ({ id: d.id, value: d.value, feed_id: f.id, feed_key: f.key, created_at: d.created_at, created_epoch: d.epoch, expiration: null, lat: null, lon: null, ele: null });
            const body = () => { try { return JSON.parse(req.text() || '{}'); } catch { return {}; } };
            let parts = rest.split('/');
            // The time service (adafruit_portalbase's get_local_time): the computer's own time, in the
            // time zone asked for (tz, an IANA name; the service's default UTC).
            if (parts[0] === 'integrations' && parts[1] === 'time') return ioTime(parts[2], req.query);
            // The image formatter (adafruit_pyportal's image_converter_url): a BMP of the size asked for, at
            // 16 bits (RGB565, BI_BITFIELDS, as OnDiskBitmap reads it) or 24; a picture made from the url.
            if (parts[0] === 'integrations' && parts[1] === 'image-formatter') {
                const w = Math.max(1, Math.min(480, Number(req.query.width) || 320)), h = Math.max(1, Math.min(480, Number(req.query.height) || 240));
                const bits = /24/.test(req.query.output || '') ? 24 : 16;
                return { status: 200, headers: { 'Content-Type': 'image/bmp' }, body: standinBmp(w, h, bits, String(req.query.url || '')) };
            }
            if (parts[0] !== 'feeds') return json(404, { error: 'not found - API documentation can be found at https://io.adafruit.com/api/docs' });
            if (parts.length === 1) {
                if (req.method === 'GET') return json(200, Object.values(u.feeds).map(feedJson));
                if (req.method === 'POST') {
                    const b = body();
                    if (!b.name) return json(400, { error: 'request failed - Validation failed: Name can\'t be blank' });
                    if (u.feeds[keyOf(b.name)]) return json(400, { error: 'request failed - Validation failed: Name must be unique within the selected group' });
                    return json(201, feedJson(make(b.name, b)));
                }
                return json(405, { error: 'method not allowed' });
            }
            const key = parts[1];
            // (ioFeedsExist, the survey's: a feed the guide asks for exists, as if the reader made it, as its guide says)
            const f = u.feeds[key] || (all?.__ioFeedsExist && req.method === 'GET' ? make(key) : undefined);
            if (parts.length === 2 || (parts.length === 3 && parts[2] === 'details')) {
                return f ? json(200, feedJson(f)) : json(404, { error: 'not found - that feed does not exist' });
            }
            if (parts[2] !== 'data') return json(404, { error: 'not found - API documentation can be found at https://io.adafruit.com/api/docs' });
            if (parts.length === 3 && req.method === 'POST') {
                const feed = f || make(key);
                const b = body();
                // The value as the program wrote it ("22.0" stays "22.0": JSON.parse would make it 22), as
                // the real service keeps it: a string's own text, or a number's digits as sent.
                const raw = (req.text().match(/"value"\s*:\s*("(?:[^"\\]|\\.)*"|[^,}\s]+)/) || [])[1];
                const value = raw === undefined ? String(b.value) : raw.startsWith('"') ? JSON.parse(raw) : raw;
                const d = { id: `0F${String(Date.now()).slice(-8)}${String(feed.data.length).padStart(4, '0')}`, value, created_at: now(), epoch: Math.floor(Date.now() / 1000) };
                feed.data.push(d);
                feed.last_value = d.value; feed.updated_at = d.created_at;
                return json(200, datum(feed, d));
            }
            if (!f) return json(404, { error: 'not found - that feed does not exist' });
            if (parts.length === 4 && parts[3] === 'last') {
                const d = f.data[f.data.length - 1];
                return d ? json(200, datum(f, d)) : json(404, { error: 'not found - this feed has no data' });
            }
            if (parts.length === 3 && req.method === 'GET') {
                const limit = Number(req.query.limit) || 1000;
                return json(200, f.data.slice(-limit).reverse().map((d) => datum(f, d)));
            }
            return json(404, { error: 'not found - API documentation can be found at https://io.adafruit.com/api/docs' });
        },
    },
    {
        name: 'OpenAI chat completions',
        hosts: ['api.openai.com'],
        guide: 'CircuitPython_GetSuperpower_PicoW_OpenAI',
        // An answer of this file's own words that quotes the start of the last user message, so it's
        // seen to answer what was asked.  "stream": true answers as server-sent events (a chunk with
        // the role, one per word, one with finish_reason "stop", then [DONE]), as the guide reads it;
        // without it, one chat.completion.
        handle(req, state) {
            if (req.path.split('?')[0] !== '/v1/chat/completions') return null;
            if (req.method !== 'POST') return json(405, { error: { message: 'Method not allowed', type: 'invalid_request_error' } });
            const auth = req.header('authorization') || '';
            if (!/^Bearer \S+/.test(auth) || /^Bearer None$/.test(auth)) {
                return json(401, { error: { message: 'Incorrect API key provided. You can find your API key at https://platform.openai.com/account/api-keys.', type: 'invalid_request_error', param: null, code: 'invalid_api_key' } });
            }
            let body;
            try { body = JSON.parse(req.text() || '{}'); } catch { return json(400, { error: { message: 'We could not parse the JSON body of your request.', type: 'invalid_request_error' } }); }
            const messages = Array.isArray(body.messages) ? body.messages : [];
            if (!messages.length) return json(400, { error: { message: "'messages' is a required property", type: 'invalid_request_error', param: 'messages' } });
            const asked = String([...messages].reverse().find((m) => m.role === 'user')?.content || '').replace(/\s+/g, ' ').trim();
            const quote = asked.length > 60 ? asked.slice(0, 57).replace(/\s+\S*$/, '') + '...' : asked;
            state.count = (state.count || 0) + 1;
            const text = `This is an offline answer from the simulator's stand-in, number ${state.count}. You asked: "${quote}". ` +
                'A real answer would come from the service; this one shows your code receiving it, word by word.';
            const id = `chatcmpl-standin-${state.count}`, created = 1763300000 + state.count, model = String(body.model || 'gpt-3.5-turbo');
            if (body.stream) {
                const chunk = (delta, finish = null) => 'data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', created, model,
                    choices: [{ index: 0, delta, logprobs: null, finish_reason: finish }] }) + '\n\n';
                const words = text.split(' ');
                const events = chunk({ role: 'assistant', content: '' }) + words.map((w, i) => chunk({ content: (i ? ' ' : '') + w })).join('') +
                    chunk({}, 'stop') + 'data: [DONE]\n\n';
                return { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' }, body: events };
            }
            return json(200, { id, object: 'chat.completion', created, model,
                choices: [{ index: 0, message: { role: 'assistant', content: text }, logprobs: null, finish_reason: 'stop' }],
                usage: { prompt_tokens: Math.ceil(asked.length / 4), completion_tokens: Math.ceil(text.length / 4), total_tokens: Math.ceil((asked.length + text.length) / 4) } });
        },
    },
    {
        name: 'NTP (the time)',
        hosts: ['0.adafruit.pool.ntp.org', '1.adafruit.pool.ntp.org', '2.adafruit.pool.ntp.org', '3.adafruit.pool.ntp.org',
            'pool.ntp.org', '0.pool.ntp.org', '1.pool.ntp.org', 'time.google.com', 'time.nist.gov'],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_Azure_IoT_Central (adafruit_ntp)',
        // A server's reply (mode 4, stratum 2) with the computer's own time: the request's transmit
        // timestamp as the originate one, as the protocol has it.
        udp(req) {
            if (req.length < 48) return null;
            const out = new Uint8Array(48), v = new DataView(out.buffer);
            out[0] = 0x24; out[1] = 2; out[2] = req[2] || 6; out[3] = 0xEC;
            out.set(new TextEncoder().encode('SIMN'), 12);
            const now = Date.now() / 1000 + 2208988800, sec = Math.floor(now), frac = Math.floor((now - sec) * 2 ** 32);
            for (const at of [16, 32, 40]) { v.setUint32(at, sec); v.setUint32(at + 4, frac); }
            out.set(req.subarray(40, 48), 24);
            return out;
        },
    },
    {
        name: 'Azure IoT Device Provisioning (MQTT)',
        hosts: ['global.azure-devices-provisioning.net'],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_Azure_IoT_Central (adafruit_azureiot)',
        // A registration (202, assigning), then its status (200, assigned to AZURE_HUB), as the real
        // service answers adafruit_azureiot's device_registration.
        mqtt: {
            connect({ username, password }) {
                const m = /^([^/]+)\/registrations\/([^/]+)\/api-version=/.exec(username || '');
                if (!m || !/^SharedAccessSignature /.test(password || '')) return 5;     // not authorized
                return 0;
            },
            publish({ topic, payload }, session) {
                const rid = (/\$rid=([^&]+)/.exec(topic) || [])[1] || '1';
                const device = (/^[^/]+\/registrations\/([^/]+)\//.exec(session.username) || [])[1] || 'device';
                if (topic.startsWith('$dps/registrations/PUT/iotdps-register/')) {
                    return [{ topic: `$dps/registrations/res/202/?$rid=${rid}&retry-after=1`, payload: JSON.stringify({ operationId: `4.standin.${device}`, status: 'assigning' }) }];
                }
                if (topic.startsWith('$dps/registrations/GET/iotdps-get-operationstatus/')) {
                    const now = new Date().toISOString();
                    return [{ topic: `$dps/registrations/res/200/?$rid=${rid}`, payload: JSON.stringify({ operationId: `4.standin.${device}`, status: 'assigned',
                        registrationState: { registrationId: device, createdDateTimeUtc: now, assignedHub: AZURE_HUB, deviceId: device, status: 'assigned',
                            substatus: 'initialAssignment', lastUpdatedDateTimeUtc: now, etag: '"standin"' } }) }];
                }
                return [];
            },
        },
    },
    {
        name: 'Azure IoT hub (MQTT)',
        hosts: [AZURE_HUB],
        guide: 'Pico_W_CircuitPython_WiFi_Examples/Pico_W_Azure_IoT_Central (adafruit_azureiot)',
        // The device twin (GET: 200 with desired and reported; a reported PATCH: 204), and telemetry
        // kept (state.telemetry: { device, topic, payload, at }) and logged.
        mqtt: {
            connect({ username, password }) {
                if (!(username || '').startsWith(`${AZURE_HUB}/`) || !/^SharedAccessSignature /.test(password || '')) return 5;
                return 0;
            },
            publish({ topic, payload }, session, state, say) {
                const rid = (/\$rid=([^&]+)/.exec(topic) || [])[1] || '1';
                if (topic.startsWith('$iothub/twin/GET/')) {
                    return [{ topic: `$iothub/twin/res/200/?$rid=${rid}`, payload: JSON.stringify({ desired: { $version: 1 }, reported: { $version: (state.reported || 1) } }) }];
                }
                if (topic.startsWith('$iothub/twin/PATCH/properties/reported/')) {
                    state.reported = (state.reported || 1) + 1;
                    return [{ topic: `$iothub/twin/res/204/?$rid=${rid}&$version=${state.reported}`, payload: '' }];
                }
                const m = /^devices\/([^/]+)\/messages\/events\//.exec(topic);
                if (m) {
                    (state.telemetry ??= []).push({ device: m[1], topic, payload, at: Date.now() });
                    say(`telemetry from ${m[1]}: ${payload.slice(0, 120)}`);
                }
                return [];
            },
        },
    },
    {
        name: 'ThingSpeak (Cheerlights)',
        hosts: ['api.thingspeak.com'],
        guide: 'MagTag_Cheerlights, MagTag_Cheerlights_LED_Animations',
        // A channel's last entry (feeds/last.json, field/N/last.json).  Channel 1417 is Cheerlights:
        // field1 a colour's name, field2 its hex; the next colour at each request, as the colour changes.
        handle(req, state) {
            const m = /^\/channels\/(\d+)\/(?:field\/(\d)|feeds)\/last\.json$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const colors = [['red', '#FF0000'], ['green', '#008000'], ['blue', '#0000FF'], ['cyan', '#00FFFF'], ['purple', '#800080'], ['orange', '#FFA500'], ['warmwhite', '#FDF5E6']];
            state.entry = (state.entry || 1000) + 1;
            const [name, hex] = colors[state.entry % colors.length];
            const entry = { created_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), entry_id: state.entry, field1: name, field2: hex };
            if (!m[2]) return json(200, entry);
            return json(200, { created_at: entry.created_at, entry_id: entry.entry_id, [`field${m[2]}`]: entry[`field${m[2]}`] ?? null });
        },
    },
    {
        name: 'time.now (time zones)',
        hosts: ['time.now'],
        guide: 'MagTag_CountdownCelebration, MagTag_NextBus',
        // /developer/api/timezone/{zone}: the computer's own time there, in the usual fields.
        handle(req) {
            const m = /^\/developer\/api\/timezone\/(.+)$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const t = zoneTime(decodeURIComponent(m[1]));
            if (!t) return json(404, { error: 'unknown location' });
            return json(200, { abbreviation: t.abbr, client_ip: '192.168.4.2', datetime: t.iso, day_of_week: t.wday, day_of_year: t.yday,
                dst: false, dst_from: null, dst_offset: 0, dst_until: null, raw_offset: t.offsetMin * 60, timezone: t.zone,
                unixtime: t.unix, utc_datetime: new Date(t.unix * 1000).toISOString().replace('Z', '+00:00'), utc_offset: t.offset, week_number: t.week });
        },
    },
    {
        name: 'GitHub raw files (the guides\' data)',
        hosts: ['raw.githubusercontent.com'],
        guide: 'MagTag_Killed_By_Google, MagTag_Covid_Vaccination, MagTag_NYC_Positivity',
        // The files these guides fetch, in their real formats, with stand-in data; the Learning Guides
        // repository's own files from a checkout when the backend has one (guideFile: the survey's);
        // any other: 404.
        handle(req, _state, all) {
            const path = decodeURIComponent(req.path.split('?')[0]);
            const otd = /^\/adafruit\/OTD\/master\/electronics\/(\d\d)_(\d\d)\.json$/.exec(path);   // (PyPortal_on_this_day: a day's entry)
            if (otd) {
                const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
                return json(200, { 'Day of the year': `${months[Number(otd[1]) - 1]} ${Number(otd[2])}`, Person: 'A Stand-in Inventor', 'Notable for': 'Electronics',
                    Year: '1900', Accomplishment: 'Made the first stand-in circuit (an entry of the simulator\'s).', 'Web Reference': 'https://learn.adafruit.com' });
            }
            const own = /^\/adafruit\/Adafruit_Learning_System_Guides\/(?:main|master)\/(.+)$/.exec(path);
            if (own && all?.__guideFile) {
                const bytes = all.__guideFile(own[1]);
                if (bytes) return { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: bytes };
            }
            const text = (body, type = 'text/plain; charset=utf-8') => ({ status: 200, headers: { 'Content-Type': type }, body });
            if (path === '/codyogden/killedbygoogle/main/graveyard.json') {
                return json(200, [
                    { dateClose: '2013-07-01', dateOpen: '2005-10-07', description: 'A web feed reader (a stand-in entry).', link: 'https://killedbygoogle.com', name: 'Google Reader', type: 'service' },
                    { dateClose: '2019-04-02', dateOpen: '2011-06-28', description: 'A social network (a stand-in entry).', link: 'https://killedbygoogle.com', name: 'Google+', type: 'service' },
                    { dateClose: '2019-04-02', dateOpen: '2014-10-22', description: 'An email app (a stand-in entry).', link: 'https://killedbygoogle.com', name: 'Inbox by Gmail', type: 'app' },
                    { dateClose: '2023-01-18', dateOpen: '2019-11-19', description: 'A game streaming service (a stand-in entry).', link: 'https://killedbygoogle.com', name: 'Stadia', type: 'service' },
                ]);
            }
            if (path === '/owid/covid-19-data/master/public/data/vaccinations/country_data/United States.csv') {
                return text(['location,date,vaccine,source_url,total_vaccinations,people_vaccinated,people_fully_vaccinated,total_boosters',
                    'United States,2023-05-08,"Johnson&Johnson, Moderna, Pfizer/BioNTech",https://covid.cdc.gov/covid-data-tracker/#vaccinations,675727611,270227181,230637348,175290843',
                    'United States,2023-05-09,"Johnson&Johnson, Moderna, Pfizer/BioNTech",https://covid.cdc.gov/covid-data-tracker/#vaccinations,676728782,270227181,230637348,176291856', ''].join('\n'), 'text/csv; charset=utf-8');
            }
            if (path === '/nychealth/coronavirus-data/master/latest/pp-by-modzcta.csv') {
                return text(['"End date","Citywide","Bronx","Brooklyn","Manhattan","Queens","Staten Island","10001","10002"',
                    '11/09/2026,4.12,4.85,3.97,3.21,4.66,4.33,2.9,3.4', '11/16/2026,4.31,5.02,4.10,3.38,4.81,4.47,3.1,3.6', ''].join('\r\n'), 'text/csv; charset=utf-8');
            }
            return { status: 404, headers: { 'Content-Type': 'text/plain' }, body: '404: Not Found' };
        },
    },
    {
        name: 'BLS public data API (CPI)',
        hosts: ['api.bls.gov'],
        guide: 'MagTag_50Cent_CPI',
        // A series' data, newest month first (the guide reads data[0] as the latest).
        handle(req) {
            const m = /^\/publicAPI\/v2\/timeseries\/data\/([A-Z0-9]+)\/?$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
            const data = [];
            for (let i = 0; i < 12; i++) {
                const d = new Date(Date.UTC(2026, 9 - i, 1));
                data.push({ year: String(d.getUTCFullYear()), period: `M${String(d.getUTCMonth() + 1).padStart(2, '0')}`, periodName: months[d.getUTCMonth()],
                    ...(i === 0 ? { latest: 'true' } : {}), value: (325.0 - i * 0.62).toFixed(3), footnotes: [{}] });
            }
            return json(200, { status: 'REQUEST_SUCCEEDED', responseTime: 120, message: [], Results: { series: [{ seriesID: m[1], data }] } });
        },
    },
    {
        name: 'NextBus (predictions, XML)',
        hosts: ['webservices.nextbus.com'],
        guide: 'MagTag_NextBus',
        // publicXMLFeed?command=predictions: arrivals some minutes away (seconds="N", as the guide finds them).
        handle(req) {
            if (req.path.split('?')[0] !== '/service/publicXMLFeed' || req.query.command !== 'predictions') return null;
            const now = Date.now(), base = 300 + Math.floor((now / 1000) % 240);
            const preds = [base, base + 660, base + 1500].map((sec) => `<prediction epochTime="${now + sec * 1000}" seconds="${sec}" minutes="${Math.floor(sec / 60)}" isDeparture="false" dirTag="${req.query.r || '1'}_0" vehicle="1234" block="9999" tripTag="1"/>`);
            const body = `<?xml version="1.0" encoding="utf-8" ?>\n<body copyright="All data copyright (stand-in) 2026."><predictions agencyTitle="${req.query.a || 'agency'}" routeTitle="${req.query.r || 'route'}" routeTag="${req.query.r || 'route'}" stopTitle="Stand-in Stop" stopTag="${req.query.s || 'stop'}"><direction title="Inbound">${preds.join('')}</direction></predictions></body>\n`;
            return { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' }, body };
        },
    },
    {
        name: 'Weblate (project statistics)',
        hosts: ['hosted.weblate.org'],
        guide: 'MagTag_Progress_Displays/weblate_translated_percent',
        handle(req) {
            const m = /^\/api\/projects\/([^/]+)\/statistics\/?$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            return json(200, { name: m[1] === 'circuitpython' ? 'CircuitPython' : m[1], url: `https://hosted.weblate.org/projects/${m[1]}/`,
                total: 52000, translated: 45604, translated_percent: 87.7, fuzzy: 1200, fuzzy_percent: 2.3, failing: 30, failing_percent: 0.1, last_change: new Date().toISOString() });
        },
    },
    {
        name: 'Reddit (a subreddit\'s listing)',
        hosts: ['www.reddit.com', 'reddit.com'],
        guide: 'MagTag_Showerthoughts',
        // /r/{sub}/hot.json (or new, top): a Listing of posts, titles of this file's own.
        handle(req) {
            const about = /^\/r\/([^/]+)\/about\.json$/.exec(req.path.split('?')[0]);      // (PyPortal_Reddit: the subscribers)
            if (about) return json(200, { kind: 't5', data: { display_name: about[1], subscribers: 123456, active_user_count: 789, public_description: 'A stand-in subreddit.' } });
            const m = /^\/r\/([^/]+)\/(hot|new|top)\.json$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const titles = ['A clock is just a counter that agreed to be round.', 'Every circuit is a short story about where electrons were allowed to go.',
                'Batteries are tiny bottles of later.', 'A blinking LED is a heartbeat with nothing to worry about.', 'Breadboards are the only boards nobody slices.',
                'Every bug was once a feature that nobody asked for.', 'A pull-up resistor is just optimism with a value.', 'Solder smoke is how metal says it agrees.',
                'Firmware is software that learned to sit still.', 'A sensor is a question the world keeps answering.'];
            const n = Math.min(Number(req.query.limit) || 10, titles.length);
            return json(200, { kind: 'Listing', data: { after: null, dist: n, children: titles.slice(0, n).map((title, i) => ({ kind: 't3',
                data: { subreddit: m[1], title, author: `standin_user_${i + 1}`, score: 1000 - i * 37, num_comments: 40 - i, created_utc: Math.floor(Date.now() / 1000) - i * 3600, id: `standin${i}` } })) } });
        },
    },
    {
        name: 'SpaceX API (launches)',
        hosts: ['api.spacexdata.com'],
        guide: 'MagTag_SpaceX',
        handle(req) {
            const m = /^\/v[45]\/launches\/(next|latest|upcoming)$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const when = new Date(Date.now() + (m[1] === 'latest' ? -5 : 9) * 86400000);
            const launch = { name: m[1] === 'latest' ? 'Stand-in Mission 41' : 'Stand-in Mission 42', flight_number: m[1] === 'latest' ? 241 : 242,
                date_utc: when.toISOString(), date_unix: Math.floor(when.getTime() / 1000), date_local: when.toISOString().replace(/\.\d+Z$/, '-05:00'),
                date_precision: 'hour', upcoming: m[1] !== 'latest', success: m[1] === 'latest' ? true : null,
                details: 'A stand-in launch: a satellite to low Earth orbit, the booster landing on a drone ship.', id: 'standin' };
            return json(200, m[1] === 'upcoming' ? [launch] : launch);
        },
    },
    {
        name: 'Open-Meteo (forecast)',
        hosts: ['api.open-meteo.com'],
        guide: 'MagTag_Weather/openmeteo',
        // /v1/forecast: the daily variables asked for, for seven days, in the time zone and the time
        // format (unixtime or ISO) asked for; values that change gently day to day.
        handle(req) {
            if (req.path.split('?')[0] !== '/v1/forecast') return null;
            const q = req.query, tz = q.timezone || 'GMT', zt = zoneTime(tz === 'GMT' ? 'Etc/UTC' : tz) || zoneTime('Etc/UTC');
            const unix = q.timeformat === 'unixtime', off = zt.offsetMin * 60;
            const midnight = Math.floor((zt.unix + off) / 86400) * 86400 - off;
            const days = [...Array(7).keys()];
            const value = { weather_code: (i) => [0, 2, 3, 61, 3, 1, 45][i], temperature_2m_max: (i) => +(17.5 + 2 * Math.sin(i)).toFixed(1),
                temperature_2m_min: (i) => +(8.2 + 1.5 * Math.cos(i)).toFixed(1), sunrise: (i) => midnight + i * 86400 + 6 * 3600 + 52 * 60,
                sunset: (i) => midnight + i * 86400 + 16 * 3600 + 51 * 60, wind_speed_10m_max: (i) => +(11 + 3 * Math.sin(i * 2)).toFixed(1),
                wind_direction_10m_dominant: (i) => (250 + i * 17) % 360, precipitation_sum: (i) => (i === 3 ? 4.2 : 0), uv_index_max: (i) => 3.1 };
            const iso = (t, dateOnly) => new Date((t + off) * 1000).toISOString().slice(0, dateOnly ? 10 : 16);
            const daily = { time: days.map((i) => (unix ? midnight + i * 86400 : iso(midnight + i * 86400, true))) };
            for (const v of String(q.daily || '').split(',').filter(Boolean)) {
                if (value[v]) daily[v] = days.map((i) => { const x = value[v](i); return (v === 'sunrise' || v === 'sunset') && !unix ? iso(x) : x; });
            }
            return json(200, { latitude: +(q.latitude || 0), longitude: +(q.longitude || 0), generationtime_ms: 0.1, utc_offset_seconds: off,
                timezone: zt.zone, timezone_abbreviation: zt.abbr, elevation: 10, daily_units: {}, daily });
        },
    },
    {
        name: 'OSHWA certification API',
        hosts: ['certificationapi.oshwa.org'],
        guide: 'oshwa_magtag_display',
        handle(req) {
            const path = req.path.split('?')[0];
            const one = /^\/api\/projects\/([A-Z]{2}\d+)$/.exec(path);
            if (path !== '/api/projects' && !one) return null;
            const items = [1, 2, 3, 4, 5, 6].map((i) => ({ oshwaUid: `US${String(2000 + i).padStart(6, '0')}`, projectName: `Stand-in Project ${i}`,
                projectDescription: `An open-source hardware project, number ${i} (a stand-in description).`, responsibleParty: 'Stand-in Maker', country: 'United States' }));
            if (one) { const it = items.find((x) => x.oshwaUid === one[1]); return it ? json(200, [it]) : json(404, { message: 'Project not found' }); }   // a list of the one, as the real API
            return json(200, { total: items.length, limit: Number(req.query.limit) || 300, offset: Number(req.query.offset) || 0, items: Number(req.query.offset) ? [] : items });
        },
    },
    {
        name: 'Open Notify (astronauts, the ISS)',
        hosts: ['api.open-notify.org'],
        guide: 'PyPortal_Astronauts, PyPortal_ISS_Tracker',
        handle(req) {
            const path = req.path.split('?')[0];
            if (path === '/astros.json') {
                const people = [['Stand-in Commander', 'ISS'], ['Stand-in Engineer', 'ISS'], ['Stand-in Scientist', 'ISS'], ['Stand-in Pilot', 'Tiangong'], ['Stand-in Specialist', 'Tiangong']];
                return json(200, { message: 'success', number: people.length, people: people.map(([name, craft]) => ({ name, craft })) });
            }
            if (path === '/iss-now.json') {       // an orbit of about 92 minutes, as the real one
                const t = Date.now() / 1000, a = (t % 5520) / 5520 * 2 * Math.PI;
                return json(200, { message: 'success', timestamp: Math.floor(t), iss_position: { latitude: (51.6 * Math.sin(a)).toFixed(4), longitude: (((t / 5520 * 360 * 0.93) % 360) - 180).toFixed(4) } });
            }
            return null;
        },
    },
    {
        name: 'Hackster (a project\'s statistics)',
        hosts: ['api.hackster.io'],
        guide: 'PyPortal_Hackster, PyPortal_HacksterStream',
        handle(req) {
            const path = req.path.split('?')[0];
            if (path === '/v2/projects' || path === '/v2/projects/') {          // the stream (PyPortal_HacksterStream)
                if (!req.query.client_id || req.query.client_id === 'None') return json(401, { error: 'invalid_client' });
                return json(200, { metadata: { total: 3 }, records: [1, 2, 3].map((i) => ({ id: 5000 + i, name: `Stand-in Project ${i}`,
                    url: `https://www.hackster.io/standin/project-${i}`, cover_image_url: `https://hackster.imgix.net/standin/cover${i}.jpg` })) });
            }
            const m = /^\/v2\/projects\/([^/?]+)$/.exec(path);
            if (!m) return null;
            if (!req.query.client_id || req.query.client_id === 'None') return json(401, { error: 'invalid_client' });
            return json(200, { id: 1234, name: m[1], url: `https://www.hackster.io/project/${m[1]}`, stats: { views: 15234, respects: 212, comments: 31, impressions: 98123 } });
        },
    },
    {
        name: 'NASA (the astronomy picture of the day)',
        hosts: ['api.nasa.gov'],
        guide: 'PyPortal_NASA',
        handle(req) {
            if (req.path.split('?')[0] !== '/planetary/apod') return null;
            if (!req.query.api_key) return json(403, { error: { code: 'API_KEY_MISSING', message: 'No api_key was supplied.' } });
            const date = new Date().toISOString().slice(0, 10);
            return json(200, { date, title: 'A Stand-in Nebula', media_type: 'image', service_version: 'v1',
                explanation: 'A picture of the day from the simulator\'s stand-in.', url: `https://apod.nasa.gov/apod/image/standin_${date}.jpg`, hdurl: `https://apod.nasa.gov/apod/image/standin_${date}_big.jpg` });
        },
    },
    {
        name: 'Cleveland Museum of Art (open access)',
        hosts: ['openaccess-api.clevelandart.org'],
        guide: 'PyPortal_CMA_Art_Frame',
        handle(req) {
            if (req.path.split('?')[0] !== '/api/artworks') return null;
            const n = Number(req.query.skip) || 1;
            return json(200, { info: { total: 30000, parameters: req.query }, data: [{ id: 100000 + n, accession_number: `1900.${n}`, title: `Stand-in Landscape No. ${n}`,
                creation_date: '1880', culture: ['American'], type: 'Painting', url: `https://clevelandart.org/art/1900.${n}`,
                creators: [{ id: 1, description: 'A Stand-in Painter (American, 1850-1920)', role: 'artist' }],
                images: { web: { url: `https://openaccess-cdn.clevelandart.org/1900.${n}/1900.${n}_web.jpg`, width: '893', height: '670' } } }] });
        },
    },
    {
        name: 'shibe.online (pictures)',
        hosts: ['shibe.online'],
        guide: 'PyPortal_Cutefuzz',
        handle(req) {
            const m = /^\/api\/(shibes|cats|birds)$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const n = Math.min(Number(req.query.count) || 1, 10);
            return json(200, [...Array(n).keys()].map((i) => `https://cdn.shibe.online/${m[1]}/standin${Date.now() % 1000}${i}.jpg`));
        },
    },
    {
        name: 'GitHub API (a repository)',
        hosts: ['api.github.com'],
        guide: 'PyPortal_GithubStars',
        handle(req) {
            const m = /^\/repos\/([^/]+)\/([^/]+)$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            return json(200, { id: 50000, name: m[2], full_name: `${m[1]}/${m[2]}`, html_url: `https://github.com/${m[1]}/${m[2]}`,
                stargazers_count: 4321, watchers_count: 4321, forks_count: 1234, open_issues_count: 567, subscribers_count: 210 });
        },
    },
    {
        name: 'Thingiverse (a user\'s things)',
        hosts: ['api.thingiverse.com'],
        guide: 'PyPortal_Thingiverse',
        handle(req) {
            const m = /^\/users\/([^/]+)\/things$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            if (!req.query.access_token || req.query.access_token === 'None') return json(401, { error: 'Unauthorized' });
            const n = Math.min(Number(req.query.per_page) || 3, 10);
            return json(200, [...Array(n).keys()].map((i) => ({ id: 4000000 + i, name: `Stand-in Thing ${i + 1}`, public_url: `https://www.thingiverse.com/thing:${4000000 + i}`,
                thumbnail: `https://cdn.thingiverse.com/assets/standin${i}/thumb.jpg`, creator: { name: m[1] } })));
        },
    },
    {
        name: 'Hackaday.io API (a project)',
        hosts: ['api.hackaday.io'],
        guide: 'PyPortal_HaDSkulls',
        handle(req) {
            const m = /^\/v1\/projects\/(\d+)$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            return json(200, { id: Number(m[1]), name: 'A Stand-in Project', skulls: 128, followers: 64, views: 9876, comments: 12 });
        },
    },
    {
        name: 'Twitter syndication (follower counts)',
        hosts: ['cdn.syndication.twimg.com'],
        guide: 'PyPortal_TwitterFollowers',
        handle(req) {
            if (req.path.split('?')[0] !== '/widgets/followbutton/info.json') return null;
            return json(200, String(req.query.screen_names || 'adafruit').split(',').map((n, i) => ({ id: String(20731304 + i), screen_name: n, name: n, followers_count: 172345 + i, following: false })));
        },
    },
    {
        name: 'Shields.io (a Discord badge)',
        hosts: ['img.shields.io'],
        guide: 'PyPortal_Discord',
        handle(req) {
            const m = /^\/discord\/(\d+)\.svg$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const body = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="20" role="img" aria-label="chat: 2345 online"><title>chat: 2345 online</title>' +
                '<g><rect width="33" height="20" fill="#555"/><rect x="33" width="87" height="20" fill="#7289da"/></g><g fill="#fff" font-size="110">' +
                '<text x="175" y="140" transform="scale(.1)">chat</text><text x="755" y="140" transform="scale(.1)">2345 online</text></g></svg>';
            return { status: 200, headers: { 'Content-Type': 'image/svg+xml;charset=utf-8' }, body };
        },
    },
    {
        name: 'NOAA Tides and Currents (predictions)',
        hosts: ['api.tidesandcurrents.noaa.gov'],
        guide: 'PyPortal_Tides/pp_tides, pp_tides_graphical',
        // datagetter?product=predictions: the day's highs and lows (interval=hilo) or six-minute heights,
        // a semidiurnal tide of about 12.4 hours.
        handle(req) {
            if (req.path.split('?')[0] !== '/api/prod/datagetter' || req.query.product !== 'predictions') return null;
            const day = new Date(); day.setUTCHours(0, 0, 0, 0);
            const fmt = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
            const period = 12.42 * 3600e3, first = day.getTime() + 2.3 * 3600e3, metric = req.query.units === 'metric';
            const height = (t) => (metric ? 0.9 : 2.95) * Math.cos(2 * Math.PI * (t - first) / period) + (metric ? 1.0 : 3.3);
            if (req.query.interval === 'hilo') {
                const out = [];
                for (let t = first; t < day.getTime() + 86400e3; t += period / 2) out.push({ t: fmt(t), v: height(t).toFixed(3), type: out.length % 2 ? 'L' : 'H' });
                return json(200, { predictions: out });
            }
            const out = [];
            for (let t = day.getTime(); t < day.getTime() + 86400e3; t += 6 * 60e3) out.push({ t: fmt(t), v: height(t).toFixed(3) });
            return json(200, { predictions: out });
        },
    },
    {
        name: 'UK Admiralty tidal API (tidal events)',
        hosts: ['admiraltyapi.azure-api.net'],
        guide: 'PyPortal_Tides/admiralty_tides, admiralty_tides_graphical',
        handle(req) {
            const m = /^\/uktidalapi\/api\/V1\/Stations\/([^/]+)\/TidalEvents$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            if (!req.header('ocp-apim-subscription-key')) return json(401, { statusCode: 401, message: 'Access denied due to missing subscription key.' });
            const day = new Date(); day.setUTCHours(0, 0, 0, 0);
            const period = 12.42 * 3600e3, first = day.getTime() + 1.7 * 3600e3, days = Number(req.query.duration) || 1, out = [];
            for (let i = 0, t = first; t < day.getTime() + days * 86400e3; i++, t += period / 2) {
                out.push({ EventType: i % 2 ? 'LowWater' : 'HighWater', DateTime: new Date(t).toISOString().slice(0, 19), IsApproximateTime: false,
                    Height: +(i % 2 ? 0.9 : 4.6).toFixed(2), IsApproximateHeight: false, Filtered: false, Date: day.toISOString().slice(0, 19) });
            }
            return json(200, out);
        },
    },
    {
        name: 'AirNow (air quality forecast)',
        hosts: ['www.airnowapi.org'],
        guide: 'PyPortal_AirQuality',
        handle(req) {
            if (!/^\/aq\/forecast\/zipCode\/?$/.test(req.path.split('?')[0])) return null;
            if (!req.query.API_KEY || req.query.API_KEY === 'None') return json(401, { WebServiceError: [{ Message: 'Invalid API key' }] });
            const today = new Date().toISOString().slice(0, 10);
            const base = { DateIssue: today, DateForecast: today, ReportingArea: 'Stand-in City', StateCode: 'NY', Latitude: 40.71, Longitude: -74.0, ActionDay: false };
            return json(200, [{ ...base, ParameterName: 'O3', AQI: 38, Category: { Number: 1, Name: 'Good' } },
                { ...base, ParameterName: 'PM2.5', AQI: 57, Category: { Number: 2, Name: 'Moderate' } }]);
        },
    },
    {
        name: 'The Space Devs (astronauts)',
        hosts: ['ll.thespacedevs.com'],
        guide: 'PyPortal_Astronauts/V2',
        handle(req) {
            if (!/^\/2\.\d\.\d\/astronaut\/?$/.test(req.path.split('?')[0])) return null;
            const people = [['Stand-in Commander', 'National Aeronautics and Space Administration', 'NASA'], ['Stand-in Engineer', 'Roscosmos', 'RFSA'],
                ['Stand-in Scientist', 'European Space Agency', 'ESA'], ['Stand-in Pilot', 'China National Space Administration', 'CNSA']];
            return json(200, { count: people.length, next: null, previous: null, results: people.map(([name, agency, abbrev], i) => ({ id: 900 + i, name,
                type: { id: 2, name: 'Government' }, in_space: true, status: { id: 1, name: 'Active' }, agency: { id: 40 + i, name: agency, abbrev } })) });
        },
    },
    {
        name: 'Electioncal (election dates)',
        hosts: ['electioncal.us'],
        guide: 'PyPortal_Electioncal_US',
        // /en/{state}/{county}/voter.json: dates from today on, as text (the guide compares them so).
        handle(req) {
            const m = /^\/en\/([^/]+)\/([^/]+)\/voter\.json$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const title = (x) => x.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
            const d = (days) => new Date(Date.now() + days * 86400e3).toISOString().slice(0, 10);
            const state = title(m[1]), county = title(m[2]);
            return json(200, { dates: [
                { state, county, date: d(12), name: 'Voter registration deadline for the stand-in election' },
                { state, county, date: d(26), name: 'Stand-in special election' },
                { state, county, date: d(140), name: 'Stand-in primary election' }] });
        },
    },
    {
        name: 'NHC (current storms)',
        hosts: ['www.nhc.noaa.gov'],
        guide: 'PyPortal_Hurricane_Tracker',
        handle(req) {
            if (req.path.split('?')[0] !== '/CurrentStorms.json') return null;
            return json(200, { activeStorms: [{ id: 'al992026', binNumber: 'AT1', name: 'Standin', classification: 'TS', intensity: '45', pressure: '1001',
                latitude: '24.6N', longitude: '68.3W', latitudeNumeric: 24.6, longitudeNumeric: -68.3, movementDir: 315, movementSpeed: 11,
                lastUpdate: new Date().toISOString().replace(/\.\d+Z$/, '.000Z') }] });
        },
    },
    {
        name: 'Last.fm (recent tracks)',
        hosts: ['ws.audioscrobbler.com'],
        guide: 'PyPortal_LastFM',
        handle(req) {
            if (req.path.split('?')[0] !== '/2.0/' || req.query.method !== 'user.getrecenttracks') return null;
            if (!req.query.api_key || req.query.api_key === 'None') return json(403, { error: 10, message: 'Invalid API key - You must be granted a valid key by last.fm' });
            const now = Math.floor(Date.now() / 1000);
            return json(200, { recenttracks: { track: [{ artist: { '#text': 'The Stand-ins' }, name: 'Offline Again', album: { '#text': 'Simulated' },
                date: { uts: String(now - 300), '#text': new Date((now - 300) * 1000).toUTCString() } }],
                '@attr': { user: req.query.user || 'user', totalPages: '12345', page: '1', perPage: String(req.query.limit || 1), total: '12345' } } });
        },
    },
    {
        name: 'Riot Games (a summoner, by name)',
        hosts: ['na1.api.riotgames.com'],
        guide: 'PyPortal_LeagueLevel',
        // (Riot has deprecated this lookup by summoner name in favour of Riot IDs: the stand-in answers
        // as the guide expects; the real service may not.)
        handle(req) {
            const m = /^\/lol\/summoner\/v4\/summoners\/by-name\/([^/]+)$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            if (!req.query.api_key || req.query.api_key === 'None') return json(401, { status: { message: 'Unauthorized', status_code: 401 } });
            return json(200, { id: 'standin', accountId: 'standin', puuid: 'standin', name: decodeURIComponent(m[1]), profileIconId: 29, revisionDate: Date.now(), summonerLevel: 187 });
        },
    },
    {
        name: 'Dashblock (a custom API)',
        hosts: ['api.dashblock.io'],
        guide: 'Dashblock_API',
        // (Dashblock's API may no longer be offered: the stand-in answers as the guide expects.)
        handle(req) {
            if (req.path.split('?')[0] !== '/model/v1') return null;
            return json(200, { entities: [{ 'guide count': '2,468' }] });
        },
    },
    {
        name: 'Google OAuth 2.0 (tokens)',
        hosts: ['oauth2.googleapis.com'],
        guide: 'MagTag_Google_Calendar, PyPortal_Google_Calendar (adafruit_oauth2)',
        // A refresh (grant_type=refresh_token: a new access token) and the limited-input device flow
        // (device/code, then the device_code grant); the tokens issued are remembered (state.tokens),
        // for the Google APIs' stand-in to accept.  Without a refresh token: 400 invalid_grant.
        handle(req, state) {
            const path = req.path.split('?')[0], q = req.query, scope = 'https://www.googleapis.com/auth/calendar.readonly';
            const issue = () => { state.n = (state.n || 0) + 1; const t = `ya29.standin-${state.n}`; (state.tokens ??= []).push(t); return t; };
            if (path === '/device/code') {
                if (!q.client_id) return json(400, { error: 'invalid_client' });
                return json(200, { device_code: 'standin-device-code', user_code: 'SIMU-LATE', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 5 });
            }
            if (path !== '/token' || req.method !== 'POST') return null;
            if (!q.client_id || q.client_id === 'None') return json(401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' });
            if (q.grant_type === 'refresh_token') {
                if (!q.refresh_token || q.refresh_token === 'None') return json(400, { error: 'invalid_grant', error_description: 'Bad Request' });
                return json(200, { access_token: issue(), expires_in: 3599, scope, token_type: 'Bearer' });
            }
            if (/device_code$/.test(q.grant_type || '')) {
                return json(200, { access_token: issue(), expires_in: 3599, refresh_token: '1//standin-refresh-token', scope, token_type: 'Bearer' });
            }
            return json(400, { error: 'unsupported_grant_type' });
        },
    },
    {
        name: 'Google Calendar API (events)',
        hosts: ['www.googleapis.com'],
        guide: 'MagTag_Google_Calendar, PyPortal_Google_Calendar',
        // A calendar's events between timeMin and timeMax, for an access token the OAuth stand-in issued
        // (401 otherwise, as Google): three, through the window, at its time zone's offset.
        handle(req, _state, standins) {
            if (/^\/youtube\/v3\/channels\/?$/.test(req.path.split('?')[0])) {     // (PyPortal_Youtube: a channel's statistics; the key checked)
                if (!req.query.key || req.query.key === 'None') return json(403, { error: { code: 403, message: 'The request is missing a valid API key.', status: 'PERMISSION_DENIED' } });
                return json(200, { kind: 'youtube#channelListResponse', items: [{ kind: 'youtube#channel', id: req.query.id || 'standin',
                    statistics: { viewCount: '9876543', subscriberCount: '432100', hiddenSubscriberCount: false, videoCount: '1234' } }] });
            }
            const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(req.path.split('?')[0]);
            if (!m) return null;
            const issued = standins?.['Google OAuth 2.0 (tokens)']?.tokens || [];
            const token = (/^Bearer (\S+)$/.exec(req.header('authorization') || '') || [])[1];
            if (!token || !issued.includes(token)) {
                return json(401, { error: { code: 401, message: 'Request had invalid authentication credentials.', status: 'UNAUTHENTICATED' } });
            }
            const q = req.query, min = Date.parse(q.timeMin || '') || Date.now(), max = Date.parse(q.timeMax || '') || min + 86400e3;
            const off = (/([+-]\d\d:\d\d|Z)$/.exec(q.timeMin || '') || ['Z'])[0];
            const offMs = off === 'Z' ? 0 : (off[0] === '-' ? -1 : 1) * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6))) * 60e3;
            const at = (t) => new Date(t + offMs).toISOString().slice(0, 19) + (off === 'Z' ? 'Z' : off);
            const names = ['Stand-in stand-up meeting', 'Lunch with the simulator', 'Solder the stand-in board'];
            const n = Math.min(Number(q.maxResults) || 3, names.length), span = max - min;
            const items = names.slice(0, n).map((summary, i) => {
                const start = min + span * (i + 1) / (n + 1) - ((min + span * (i + 1) / (n + 1)) % 1800e3);
                return { kind: 'calendar#event', id: `standin${i}`, status: 'confirmed', summary, start: { dateTime: at(start) }, end: { dateTime: at(start + 3600e3) } };
            });
            return json(200, { kind: 'calendar#events', summary: decodeURIComponent(m[1]), timeZone: 'UTC', items });
        },
    },
    {
        name: 'The COVID Tracking Project (ended)',
        hosts: ['api.covidtracking.com'],
        guide: 'MagTag_CovidTracking',
        // (The project stopped collecting data in March 2021: its last figures, as the guide reads them.)
        handle(req) {
            if (req.path.split('?')[0] !== '/v1/us/current.json') return null;
            return json(200, [{ date: 20210307, states: 56, positive: 28756489, positiveIncrease: 41835, hospitalizedCurrently: 40199,
                hospitalizedIncrease: 726, death: 515151, deathIncrease: 842, dateChecked: '2021-03-07T24:00:00Z', lastModified: '2021-03-07T24:00:00Z' }]);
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
    // A Date header, as every real server sends (the Open-Meteo guide reads the time from it).
    const head = `HTTP/1.1 ${status} ${STATUS[status] || 'OK'}\r\nDate: ${new Date().toUTCString()}\r\nServer: circuitpython-standin\r\n` +
        Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('') +
        `Content-Length: ${b.length}\r\nConnection: close\r\n\r\n`;
    const h = enc.encode(head);
    const out = new Uint8Array(h.length + b.length);
    out.set(h); out.set(b, h.length);
    return out;
}

// ── MQTT 3.1.1, as a broker: for services with mqtt hooks ──
// connect({ clientId, username, password }) -> 0 (accepted) or a CONNACK refusal code;
// publish({ topic, payload, qos }, session, state, say) -> [{ topic, payload }] to send the client
// (those its subscriptions match).  The packets: CONNECT, SUBSCRIBE, UNSUBSCRIBE, PUBLISH (QoS 0, 1),
// PUBACK, PINGREQ, DISCONNECT; parsed as they arrive (split across writes or several in one).

const topicMatches = (filter, topic) => {
    const f = filter.split('/'), t = topic.split('/');
    for (let i = 0; i < f.length; i++) {
        if (f[i] === '#') return true;
        if (i >= t.length) return false;
        if (f[i] !== '+' && f[i] !== t[i]) return false;
    }
    return f.length === t.length;
};

function mqttSession(service, { ev, say, state, label }) {
    let pending = new Uint8Array(0), connected = false, closed = false;
    const session = { clientId: '', username: '', subscriptions: [] };
    const send = (bytes) => { if (!closed) ev.data(bytes); };
    const remaining = (n) => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; out.push(b); } while (n); return out; };
    const str = (text) => { const b = enc.encode(text); return [b.length >> 8, b.length & 255, ...b]; };
    const packet = (first, body) => new Uint8Array([first, ...remaining(body.length), ...body]);
    const deliver = (list) => {
        for (const m of list || []) {
            if (!session.subscriptions.some((f) => topicMatches(f, m.topic))) continue;
            send(packet(0x30, [...str(m.topic), ...enc.encode(m.payload ?? '')]));
        }
    };
    const handle = (type, flags, body) => {
        let i = 0;
        const u16 = () => { const v = (body[i] << 8) | body[i + 1]; i += 2; return v; };
        const text = () => { const n = u16(); const t = dec.decode(body.subarray(i, i + n)); i += n; return t; };
        if (type === 1) {                                           // CONNECT
            text(); i += 1; const cflags = body[i++]; u16();         // protocol name, level, flags, keep-alive
            session.clientId = text();
            if (cflags & 0x04) { text(); text(); }                    // will topic and message
            session.username = cflags & 0x80 ? text() : '';
            const password = cflags & 0x40 ? text() : '';
            const rc = service.mqtt.connect?.({ clientId: session.clientId, username: session.username, password }) ?? 0;
            say(`${label}: MQTT connect ${session.clientId || '(no id)'} -> ${rc === 0 ? 'accepted' : 'refused (' + rc + ')'}`);
            send(packet(0x20, [0, rc]));
            if (rc === 0) connected = true; else { closed = true; ev.closed(); }
        } else if (!connected) {
            closed = true; ev.closed();
        } else if (type === 8) {                                    // SUBSCRIBE
            const id = u16(), granted = [], added = [];
            while (i < body.length) { const f = text(); const q = body[i++] & 3; session.subscriptions.push(f); added.push(f); granted.push(Math.min(q, 1)); }
            send(packet(0x90, [id >> 8, id & 255, ...granted]));
            for (const f of added) deliver(service.mqtt.subscribed?.(f, session, state, say) || []);
        } else if (type === 10) {                                   // UNSUBSCRIBE
            const id = u16();
            while (i < body.length) { const f = text(); session.subscriptions = session.subscriptions.filter((x) => x !== f); }
            send(packet(0xB0, [id >> 8, id & 255]));
        } else if (type === 3) {                                    // PUBLISH
            const qos = (flags >> 1) & 3, topic = text();
            const id = qos ? u16() : 0;
            const payload = dec.decode(body.subarray(i));
            if (qos === 1) send(packet(0x40, [id >> 8, id & 255]));
            deliver(service.mqtt.publish?.({ topic, payload, qos }, session, state, say) || []);
        } else if (type === 12) {                                   // PINGREQ
            send(packet(0xD0, []));
        } else if (type === 14) {                                   // DISCONNECT
            closed = true; ev.closed();
        }                                                           // (PUBACK and the rest: nothing to answer)
    };
    return {
        write: (bytes) => {
            const n = new Uint8Array(pending.length + bytes.length); n.set(pending); n.set(bytes, pending.length); pending = n;
            for (;;) {
                if (pending.length < 2) return;
                let len = 0, mul = 1, at = 1, b;
                do { if (at >= pending.length) return; b = pending[at++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
                if (pending.length < at + len) return;
                const first = pending[0], body = pending.slice(at, at + len);
                pending = pending.slice(at + len);
                handle(first >> 4, first & 15, body);
            }
        },
        close: () => { closed = true; },
    };
}

/**
 * The backend.  options: standins (the list, STANDINS by default), log(line) (each request), and
 * state (the stand-ins' memory across requests: the next quote, a feed's values; kept per backend).
 */
export function standinsBackend({ standins = STANDINS, log = null, state = {}, guideFile = null, ioFeedsExist = false } = {}) {
    if (guideFile) state.__guideFile = guideFile;
    if (ioFeedsExist) state.__ioFeedsExist = true;   // (the survey's: Adafruit IO feeds a guide asks for exist)     // (a Learning Guides checkout's files, for the GitHub stand-in)
    const say = (line) => { try { log?.(`[net] stand-in ${line}`); } catch { /* a log that throws */ } };
    const backend = {
        name: 'standins',
        state,
        // Everything is answered at once (resolveSync; open returns the connection; replies inline),
        // so an answer is there when the program looks, even inside a call from C without JSPI.
        resolveSync: (host) => {
            if (standinFor(host, standins)) return ['203.0.113.10'];     // (TEST-NET-3: an address no one has)
            say(`no stand-in for ${host}: it doesn't resolve`);
            throw Object.assign(new Error(`no stand-in for ${host}`), { code: 'ENOTFOUND' });
        },
        resolve: async (host) => backend.resolveSync(host),
        open: ({ kind, host, port, tls, serverName }, ev) => {
            const service = standinFor(serverName || host, standins);
            const usable = service && (kind === 'udp' ? service.udp : (service.handle || service.mqtt));
            if (!usable) { ev.failed(service ? 'ECONNREFUSED' : 'EHOSTUNREACH'); return null; }
            ev.opened(null);
            const svcState = state[service.name] ??= {};
            if (kind === 'udp') {                       // a datagram service (NTP): each one answered
                return {
                    write: (bytes) => {
                        const reply = service.udp(bytes, svcState);
                        say(`udp ${host}:${port} -> ${reply ? reply.length + ' B' : 'no answer'} (${service.name})`);
                        if (reply) ev.data(reply);
                    },
                    close: () => {},
                };
            }
            if (service.mqtt && (!service.handle || port === 1883 || port === 8883)) return mqttSession(service, { ev, say, state: svcState, label: `${host}:${port}${tls ? ' (TLS)' : ''}` });
            let pending = new Uint8Array(0), done = false;
            const answer = () => {
                if (done) return;
                const req = parseRequest(pending);
                if (!req) return;
                done = true;
                const hostName = (req.header('host') || serverName || host).replace(/:\d+$/, '');
                let res;
                try {
                    res = service.handle(req, state[service.name] ??= {}, state) || json(404, { error: 'not found', path: req.path });
                } catch (e) {
                    res = json(500, { error: String(e?.message || e) });
                }
                say(`${req.method} ${hostName}${req.path.split('?')[0]} -> ${res.status} (${service.name}${tls ? ', https' : ''})`);
                ev.data(responseBytes(res)); ev.closed();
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
    return backend;
}
