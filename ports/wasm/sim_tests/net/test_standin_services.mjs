// The stand-ins' replies (js/net/standins.mjs), each service asked as its Learning Guide asks it, and
// checked for the fields that guide reads (its json_path, or what its code parses): so a change to a
// stand-in can't quietly break a guide.  Also the image formatter's BMP, the Date header on every reply
// (through the backend's own HTTP path), and the keys checked where the real services check them.
// No simulator: fast.
//   node sim_tests/net/test_standin_services.mjs     (from ports/wasm)
import { STANDINS, standinsBackend } from '../../js/net/standins.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const state = {};
const ask = (host, path, { method = 'GET', headers = {}, body = '' } = {}) => {
    const svc = STANDINS.find((s) => s.hosts.includes(host));
    if (!svc) return { status: 0, body: `no stand-in for ${host}` };
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const req = { method, path, query: Object.fromEntries(new URLSearchParams(path.split('?')[1] || '')), headers: lower,
        header: (n) => lower[n.toLowerCase()], text: () => body };
    const r = svc.handle(req, state[svc.name] ??= {}, state) || { status: 404, body: '' };
    return { ...r, json: () => JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) };
};
const at = (obj, path) => path.reduce((o, k) => (o == null ? undefined : o[k]), obj);
const has = (r, path) => r.status === 200 && at(r.json(), path) !== undefined;

// Adafruit IO: the key in the header or the query; the time service; stats; the image formatter.
check(ask('io.adafruit.com', '/api/v2/u/feeds/x').status === 401, 'Adafruit IO without a key: 401');
const strf = ask('io.adafruit.com', '/api/v2/u/integrations/time/strftime?x-aio-key=k&tz=America/New_York&fmt=%25Y-%25m-%25d+%25H%3A%25M%3A%25S.%25L+%25j+%25u+%25z+%25Z');
check(strf.status === 200 && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \d{3} [1-7] [+-]\d{4} E[SD]T$/.test(strf.body), `Adafruit IO's time, as adafruit_portalbase asks (${strf.body})`);
check(has(ask('io.adafruit.com', '/api/v2/stats?x-aio-key=k'), ['users', 'users_active_30_days']), 'Adafruit IO stats: users.users_active_30_days');
const bmp = ask('io.adafruit.com', '/api/v2/u/integrations/image-formatter?x-aio-key=k&width=320&height=240&output=BMP16&url=https%3A//x/y.jpg');
const v = bmp.body instanceof Uint8Array ? new DataView(bmp.body.buffer) : null;
check(v && bmp.body[0] === 0x42 && bmp.body[1] === 0x4D && v.getInt32(18, true) === 320 && v.getInt32(22, true) === 240 && v.getUint16(28, true) === 16
    && v.getUint32(30, true) === 3 && v.getUint32(2, true) === bmp.body.length, 'the image formatter: a 320x240 16-bit BMP with bitfields, its size right');

// Each guide's fields.
const fields = [
    ['api.thingspeak.com', '/channels/1417/field/2/last.json', ['field2'], 'Cheerlights'],
    ['time.now', '/developer/api/timezone/America/New_York', ['datetime'], 'Countdown, NextBus'],
    ['raw.githubusercontent.com', '/codyogden/killedbygoogle/main/graveyard.json', [0, 'dateClose'], 'Killed by Google'],
    ['api.bls.gov', '/publicAPI/v2/timeseries/data/CUUR0000SA0', ['Results', 'series', 0, 'data', 0, 'value'], '50 Cent CPI'],
    ['hosted.weblate.org', '/api/projects/circuitpython/statistics/', ['translated_percent'], 'Weblate'],
    ['www.reddit.com', '/r/showerthoughts/hot.json?limit=10', ['data', 'children', 0, 'data', 'title'], 'Showerthoughts'],
    ['api.spacexdata.com', '/v4/launches/next', ['date_local'], 'SpaceX'],
    ['api.open-meteo.com', '/v1/forecast?latitude=1&longitude=2&daily=weather_code,temperature_2m_max,sunrise&timeformat=unixtime&timezone=America/New_York', ['daily', 'sunrise', 0], 'Open-Meteo'],
    ['certificationapi.oshwa.org', '/api/projects/US002001', [0, 'projectDescription'], 'OSHWA'],
    ['api.open-notify.org', '/astros.json', ['people', 0, 'name'], 'Astronauts'],
    ['api.open-notify.org', '/iss-now.json', ['iss_position', 'latitude'], 'ISS Tracker'],
    ['api.hackster.io', '/v2/projects/x?client_id=a&client_secret=b', ['stats', 'respects'], 'Hackster'],
    ['api.hackster.io', '/v2/projects?client_id=a&client_secret=b', ['records', 0, 'cover_image_url'], 'Hackster stream'],
    ['api.nasa.gov', '/planetary/apod?api_key=DEMO_KEY', ['url'], 'NASA'],
    ['openaccess-api.clevelandart.org', '/api/artworks?cc0=1&has_image=1&limit=1&skip=5', ['data', 0, 'images', 'web', 'url'], 'CMA art frame'],
    ['shibe.online', '/api/shibes?count=1', [0], 'Cutefuzz'],
    ['api.github.com', '/repos/adafruit/circuitpython', ['stargazers_count'], 'GitHub stars'],
    ['api.thingiverse.com', '/users/adafruit/things?per_page=1&access_token=t', [0, 'thumbnail'], 'Thingiverse'],
    ['api.hackaday.io', '/v1/projects/1340?api_key=k', ['skulls'], 'HaD skulls'],
    ['cdn.syndication.twimg.com', '/widgets/followbutton/info.json?screen_names=adafruit', [0, 'followers_count'], 'Twitter followers'],
    ['api.tidesandcurrents.noaa.gov', '/api/prod/datagetter?date=today&product=predictions&interval=hilo&units=metric', ['predictions', 0, 'type'], 'NOAA tides'],
    ['www.airnowapi.org', '/aq/forecast/zipCode/?zipCode=10001&API_KEY=k', [1, 'AQI'], 'Air quality'],
    ['ll.thespacedevs.com', '/2.2.0/astronaut/?in_space=true', ['results', 0, 'name'], 'Astronauts V2'],
    ['electioncal.us', '/en/california/alameda/voter.json', ['dates', 1, 'county'], 'Electioncal'],
    ['www.nhc.noaa.gov', '/CurrentStorms.json', ['activeStorms', 0, 'latitudeNumeric'], 'Hurricane tracker'],
    ['ws.audioscrobbler.com', '/2.0/?method=user.getrecenttracks&limit=1&format=json&api_key=k', ['recenttracks', '@attr', 'totalPages'], 'Last.fm'],
    ['na1.api.riotgames.com', '/lol/summoner/v4/summoners/by-name/x?api_key=k', ['summonerLevel'], 'League level'],
    ['api.dashblock.io', '/model/v1?api_key=k', ['entities', 0, 'guide count'], 'Dashblock'],
    ['www.adafruit.com', '/api/products?format=micro&new=1&random=1', [0, 'image'], 'NewNewNew'],
    ['www.reddit.com', '/r/circuitpython/about.json', ['data', 'subscribers'], 'Reddit subscribers'],
    ['www.googleapis.com', '/youtube/v3/channels/?part=statistics&id=x&key=k', ['items', 0, 'statistics', 'subscriberCount'], 'YouTube'],
    ['raw.githubusercontent.com', '/adafruit/OTD/master/electronics/11_17.json', ['Accomplishment'], 'On this day'],
    ['api.openweathermap.org', '/data/2.5/forecast?lat=1&lon=2&appid=k', ['city', 'timezone'], 'MagTag forecast'],
    ['api.openweathermap.org', '/data/2.5/onecall?exclude=minutely&lat=1&lon=2&appid=k', ['daily', 0, 'weather', 0, 'icon'], 'MagTag One Call'],
    ['api.twitter.com', '/1.1/statuses/user_timeline.json?screen_name=x&count=1&tweet_mode=extended', null, 'MagTag Twitter (needs its bearer token)'],
    ['api.covidtracking.com', '/v1/us/current.json', [0, 'dateChecked'], 'COVID Tracking'],
];
for (const [host, path, jp, guide] of fields) {
    if (!jp) { check(ask(host, path).status === 401, `${guide}: 401 without it`); continue; }
    const r = ask(host, path);
    check(has(r, jp), `${guide}: ${host} answers ${JSON.stringify(jp)}${r.status !== 200 ? ` (status ${r.status})` : ''}`);
}

// What guides parse as text.
const nyc = ask('raw.githubusercontent.com', '/nychealth/coronavirus-data/master/latest/pp-by-modzcta.csv').body.split('\r\n');
check(/^"End date","Citywide","Bronx"/.test(nyc[0]) && nyc[nyc.length - 1] === '' && nyc[nyc.length - 2].split(',').length === nyc[0].split(',').length, 'NYC positivity: \\r\\n lines, the latest second to last, as many fields as the header');
check(/seconds="\d+"/.test(ask('webservices.nextbus.com', '/service/publicXMLFeed?command=predictions&a=x&r=1&s=2').body), 'NextBus: predictions with seconds="N"');
check(/>\d+ online</.test(ask('img.shields.io', '/discord/327254708534116352.svg').body), 'Discord: the badge says "N online"');
check(ask('admiraltyapi.azure-api.net', '/uktidalapi/api/V1/Stations/0113/TidalEvents?duration=1').status === 401
    && has(ask('admiraltyapi.azure-api.net', '/uktidalapi/api/V1/Stations/0113/TidalEvents?duration=1', { headers: { 'Ocp-Apim-Subscription-Key': 'k' } }), [0, 'EventType']),
    'Admiralty tides: 401 without the subscription key, events with it');

// Google: a token refreshed, then events only for a token it issued.
const tok = ask('oauth2.googleapis.com', '/token?client_id=c&client_secret=s&grant_type=refresh_token&refresh_token=r', { method: 'POST' });
const access = tok.status === 200 && tok.json().access_token;
check(Boolean(access) && tok.json().expires_in > 0, 'Google: a refresh gives an access token');
check(ask('oauth2.googleapis.com', '/token?client_id=c&client_secret=s&grant_type=refresh_token', { method: 'POST' }).status === 400, 'Google: no refresh token, 400');
const cal = '/calendar/v3/calendars/x/events?maxResults=3&timeMin=2026-11-17T00:00:00-05:00&timeMax=2026-11-18T00:00:00-05:00&orderBy=startTime&singleEvents=true';
check(ask('www.googleapis.com', cal, { headers: { Authorization: 'Bearer made-up' } }).status === 401, 'Google Calendar: a token it never issued, 401');
const ev = ask('www.googleapis.com', cal, { headers: { Authorization: `Bearer ${access}` } });
check(has(ev, ['items', 0, 'start', 'dateTime']) && /-05:00$/.test(ev.json().items[0].start.dateTime), 'Google Calendar: the events, at the window\'s offset');

// Through the backend's HTTP path: the Date header, as every real server sends.
const backend = standinsBackend({ log: () => {} });
let reply = '';
const conn = backend.open({ kind: 'tcp', host: 'api.github.com', port: 443, tls: true, serverName: 'api.github.com' },
    { opened() {}, data: (b) => { reply += new TextDecoder().decode(b); }, closed() {}, failed() {} });
conn.write(new TextEncoder().encode('GET /repos/a/b HTTP/1.1\r\nHost: api.github.com\r\n\r\n'));
check(/^HTTP\/1\.1 200 OK\r\n/.test(reply) && /\r\nDate: \w{3}, \d\d \w{3} \d{4} \d\d:\d\d:\d\d GMT\r\n/.test(reply), 'every reply has a Date header (Open-Meteo reads the time from it)');

// The OpenWeatherMap geocoding the MagTag weather guides read with eval(): no JSON true, false or null.
check(!/\b(true|false|null)\b/.test(ask('api.openweathermap.org', '/geo/1.0/direct?q=New+York&appid=k').body), 'OpenWeatherMap geocoding: nothing Python\'s eval() can\'t read');

// Adafruit IO over MQTT, through the backend (port 1883): connect, subscribe, publish; the value echoed
// to the subscriber, and kept in the same feed the HTTP API serves.
const io = standinsBackend({ log: () => {} });
const got = [];
const mconn = io.open({ kind: 'tcp', host: 'io.adafruit.com', port: 1883, tls: false, serverName: 'io.adafruit.com' },
    { opened() {}, data: (b) => got.push(...b), closed() {}, failed() {} });
const str = (t) => { const b = new TextEncoder().encode(t); return [b.length >> 8, b.length & 255, ...b]; };
const pkt = (first, body) => [first, body.length, ...body];
mconn.write(new Uint8Array(pkt(0x10, [...str('MQTT'), 4, 0xC2, 0, 60, ...str('client'), ...str('user'), ...str('key')])));
mconn.write(new Uint8Array(pkt(0x82, [0, 1, ...str('user/feeds/moisture'), 0])));
mconn.write(new Uint8Array(pkt(0x30, [...str('user/feeds/moisture'), ...new TextEncoder().encode('512')])));
const gotText = new TextDecoder().decode(new Uint8Array(got));
check(got[0] === 0x20 && got[3] === 0, 'Adafruit IO over MQTT: connect accepted (CONNACK 0)');
check(got.includes(0x90) && /user\/feeds\/moisture512/.test(gotText), 'Adafruit IO over MQTT: subscribed, and the value published comes back to the subscriber');
const ioSvc = STANDINS.find((x) => x.hosts.includes('io.adafruit.com'));
const last = ioSvc.handle({ method: 'GET', path: '/api/v2/user/feeds/moisture/data/last', query: {}, headers: { 'x-aio-key': 'k' }, header: (n) => (n === 'x-aio-key' ? 'k' : undefined), text: () => '' },
    io.state['Adafruit IO (HTTP API v2)'], io.state);
check(last.status === 200 && JSON.parse(last.body).value === '512', 'Adafruit IO: the value published over MQTT reads back over HTTP (the same feed)');

console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
