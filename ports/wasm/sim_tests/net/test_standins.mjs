// The Learning Guides' web services, answered offline by the stand-in backend (js/net/standins.mjs),
// in Node, on the simulated Pico 2 W, through adafruit_requests as the guides use it (from the bundle:
// CPWASM_BUNDLE_LIB).  It also guards two faults the stand-ins found:
//   * a lookup by name still pending at its first poll was taken for an error (port/simnet.c compared
//     with WASI's EAGAIN, the bridge answers with CircuitPython's): every lookup by name failed;
//   * without JSPI, a TLS socket's waits (connect, recv_into) couldn't pause: ssl.py passed its calls
//     on through __getattr__, whose bound methods are called through C; and adafruit_requests reads
//     a reply in a constructor (from C): socketpool's send() now waits for a whole HTTP request's reply.
// Run under Node 22 (no JSPI) the second fault shows; under Node 26 (JSPI) the waits pause anyway.
//   node sim_tests/net/test_standins.mjs     (from ports/wasm, after building the Pico 2 W)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, cp } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('FAIL CPWASM_BUNDLE_LIB is not set (the Adafruit bundle\'s lib/, for adafruit_requests)'); process.exit(1); }

const program = [
    'import os, wifi, socketpool, ssl, adafruit_requests',
    'wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))',
    'pool = socketpool.SocketPool(wifi.radio)',
    'print("lookup:", pool.getaddrinfo("www.adafruit.com", 443)[0][-1][0])',
    'requests = adafruit_requests.Session(pool, ssl.create_default_context())',
    'r = requests.get("https://www.adafruit.com/api/quotes.php")',
    'print("quote:", r.status_code, r.json()[0]["author"])',
    'r = requests.get("http://api.openweathermap.org/data/2.5/weather?q=Boston,US")',
    'print("weather, no key:", r.status_code)',
    'w = requests.get("http://api.openweathermap.org/data/2.5/weather?q=Boston,US&appid=k").json()',
    'print("weather:", w["name"], w["weather"][0]["main"], w["main"]["humidity"], round(w["main"]["temp"] - 273.15, 1))',
    'url = "https://api.twitter.com/2/tweets/search/recent?query=x&tweet.fields=created_at"',
    'print("tweets, no token:", requests.get(url).status_code)',
    'd = requests.get(url, headers={"Authorization": "Bearer t"}).json()["data"][0]',
    'print("tweet:", len(d["id"]) > 10, d["created_at"][:4], d["text"][:9])',
    'try:',
    '    requests.get("https://example.com/")',
    'except Exception as e:',
    '    print("no stand-in:", type(e).__name__)',
    'print("done")',
].join('\n');

const drive = await mkdtemp(path.join(os.tmpdir(), 'standins-'));
await mkdir(path.join(drive, 'lib'));
for (const l of ['adafruit_requests.py', 'adafruit_connection_manager.py']) await cp(path.join(lib, l), path.join(drive, 'lib', l));
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, network: { backend: 'standins' } });
await sim.start();
await sim.writeDriveFile('settings.toml', 'CIRCUITPY_WIFI_SSID = "simnet"\nCIRCUITPY_WIFI_PASSWORD = "simpassword"\n');
await sim.writeDriveFile('t.py', program);
const t0 = Date.now();
sim.runFile('/t.py');
await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => sim.state().phase !== 'code' });
const ms = Date.now() - t0;
const out = sim.readConsole({ all: true });
sim.close();

const line = (re) => out.match(re);
check(/lookup: www\.adafruit\.com/.test(out), 'a lookup by name answers (not "Name or service not known" at the first poll)');
check(/quote: 200 Stand-in, Workshop Sayings/.test(out), 'an HTTPS GET through adafruit_requests: the quotes stand-in answers, its JSON read');
check(/weather, no key: 401/.test(out), 'OpenWeatherMap without its key: 401, as the real one');
check(/weather: Boston Clouds 72 12\.2/.test(out), `OpenWeatherMap with a key: the city asked for, and the fields the guide reads (${line(/weather: .*/)?.[0] || 'none'})`);
check(/tweets, no token: 401/.test(out), 'the Twitter v2 search without a bearer token: 401');
check(/tweet: True 2026 NEW GUIDE/.test(out), 'the Twitter v2 search with a token: a post with an id, a date and text');
check(/no stand-in: gaierror/.test(out) && /\[net\] stand-in no stand-in for example\.com/.test(out), 'a host with no stand-in doesn\'t resolve, and the log names it');
check(/\bdone\b/.test(out) && ms < 20000, `the program finished (in ${ms} ms: no wait ran into its timeout)`);
const reqs = (out.match(/\[net\] stand-in (GET|POST) /g) || []).length;
check(reqs === 5, `each request to a stand-in logged (${reqs} of 5; example.com has none)`);
if (failed) console.log(out);

// Adafruit IO, as the Pico W guide uses it (adafruit_io's IO_HTTP), on a Pico 2 W with an AHT20 on GP0
// and GP1 (the custom board's parts catalog, read through adafruit_ahtx0): a feed that isn't there
// (404, so the guide makes it), made, sent to, read back; and the key checked.
const drive2 = await mkdtemp(path.join(os.tmpdir(), 'standins-io-'));
await mkdir(path.join(drive2, 'lib'));
for (const l of ['adafruit_requests.py', 'adafruit_connection_manager.py', 'adafruit_ahtx0.py', 'adafruit_io']) await cp(path.join(lib, l), path.join(drive2, 'lib', l), { recursive: true });
for (const l of ['adafruit_minimqtt', 'adafruit_bus_device']) await cp(path.join(lib, l), path.join(drive2, 'lib', l), { recursive: true }).catch(() => {});
const io = new Simulator({ board: 'raspberry_pi_pico2_w', drive: drive2, network: { backend: 'standins' },
    custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W with an AHT20', base: 'raspberry_pi_pico2_w',
        parts: [{ id: 'aht20', type: 'aht20', i2c: { scl: 'GP1', sda: 'GP0' } }] } });
await io.start();
await io.writeDriveFile('settings.toml', 'CIRCUITPY_WIFI_SSID = "simnet"\nCIRCUITPY_WIFI_PASSWORD = "simpassword"\n');
await io.writeDriveFile('t.py', [
    'import os, board, busio, wifi, socketpool, ssl, adafruit_requests, adafruit_ahtx0',
    'from adafruit_io.adafruit_io import IO_HTTP, AdafruitIO_RequestError',
    'wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))',
    'requests = adafruit_requests.Session(socketpool.SocketPool(wifi.radio), ssl.create_default_context())',
    'aht = adafruit_ahtx0.AHTx0(busio.I2C(board.GP1, board.GP0))',
    'print("aht20:", round(aht.temperature, 1), round(aht.relative_humidity, 1))',
    'io = IO_HTTP("picow", "k", requests)',
    'try:',
    '    io.get_feed("pitemp")',
    'except AdafruitIO_RequestError as e:',
    '    print("no feed yet:", "404" in str(e))',
    'feed = io.create_new_feed("pitemp")',
    'print("made:", feed["key"], io.get_feed("pitemp")["name"])',
    'io.send_data(feed["key"], round(aht.temperature, 1))',
    'print("last:", io.receive_data(feed["key"])["value"])',
    'try:',
    '    IO_HTTP("picow", "", requests).get_feed("pitemp")',
    'except AdafruitIO_RequestError as e:',
    '    print("no key:", "401" in str(e))',
    'print("done")',
].join('\n'));
io.runFile('/t.py');
await io.waitFor({ timeoutMs: 30000, minMs: 50, until: () => io.state().phase !== 'code' });
const out2 = io.readConsole({ all: true });
io.close();
check(/aht20: 22\.0 45\.0/.test(out2), 'an AHT20 on GP0 and GP1 (the parts catalog), read through adafruit_ahtx0');
check(/no feed yet: True/.test(out2), 'Adafruit IO: a feed that isn\'t there is a 404 (AdafruitIO_RequestError, so the guide makes it)');
check(/made: pitemp pitemp/.test(out2), 'Adafruit IO: the feed made, then found');
check(/last: 22\.0/.test(out2), 'Adafruit IO: the value sent reads back (data/last)');
check(/no key: True/.test(out2), 'Adafruit IO without its key: 401');
check(/\bdone\b/.test(out2), 'the Adafruit IO program finished');
if (!/\bdone\b/.test(out2) || failed) console.log(out2);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
