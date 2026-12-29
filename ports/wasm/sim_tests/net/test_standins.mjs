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
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, cp } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

// The console's host lines (js/console-lines.mjs), on their own: a [net] line that comes while the program's line
// is unfinished waits for its end; one that comes before the program's output was drained goes after it; one
// held by a line that doesn't end (a prompt) goes on a line of its own after a moment.  (Before 479 the [net]
// lines were written at once: now and then one landed inside a printed line, "weather, no key: [net] lookup ...",
// and the checks below failed: 2 runs in 36 here, one on GitHub.)
{
    const { ConsoleLines } = await import('../../js/console-lines.mjs');
    let shown = '', pending = '';
    const lines = new ConsoleLines((t) => { shown += t; }, () => { const t = pending; pending = ''; lines.write(t); }, 40);
    lines.write('weather, no key: ');
    lines.host('[net] lookup api.example -> 203.0.113.10\n');
    lines.write('401\n');
    pending = 'quote: 200\n';
    lines.host('[net] stand-in GET api.example -> 200\n');
    lines.write('Name? ');
    lines.host('[net] connect api.example:80: closed\n');
    await new Promise((r) => setTimeout(r, 120));
    check(shown === 'weather, no key: 401\n[net] lookup api.example -> 203.0.113.10\nquote: 200\n[net] stand-in GET api.example -> 200\nName? \n[net] connect api.example:80: closed\n',
        `the console's host lines: after the program's line ends, after what it printed before, and on their own line after a prompt (${JSON.stringify(shown)})`);
}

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

const drive = await tempDir('standins-');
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
check(/lookup: \d+\.\d+\.\d+\.\d+\r?\n/.test(out), 'a lookup by name answers with an address, as on a board (not "Name or service not known" at the first poll); the GETs below go to the name it was looked up by');
check(/quote: 200 Stand-in, Workshop Sayings/.test(out), 'an HTTPS GET through adafruit_requests: the quotes stand-in answers, its JSON read');
check(/weather, no key: 401/.test(out), 'OpenWeatherMap without its key: 401, as the real one');
check(/weather: Boston Clouds 72 12\.2/.test(out), `OpenWeatherMap with a key: the city asked for, and the fields the guide reads (${line(/weather: .*/)?.[0] || 'none'})`);
check(/tweets, no token: 401/.test(out), 'the Twitter v2 search without a bearer token: 401');
check(/tweet: True 2026 NEW GUIDE/.test(out), 'the Twitter v2 search with a token: a post with an id, a date and text');
check(/no stand-in: gaierror/.test(out) && /\[net\] stand-in no stand-in for example\.com/.test(out), 'a host with no stand-in doesn\'t resolve, and the log names it');
check(/\bdone\b/.test(out) && ms < 20000, `the program finished (in ${ms} ms: no wait ran into its timeout)`);
// In the order they happened: each line the program printed before its next request comes before that request's
// [net] lines (before 479 the printed lines came when the console next drained them, mostly after).
const at = (re) => out.search(re);
check(at(/quote: 200/) < at(/\[net\] stand-in GET api\.openweathermap\.org.* -> 401/) && at(/weather, no key: 401/) < at(/\[net\] stand-in GET api\.openweathermap\.org.* -> 200/)
    && at(/weather: Boston/) < at(/\[net\] stand-in GET api\.twitter\.com.* -> 401/), 'the program\'s printed lines and the [net] lines in the order they happened');
const reqs = (out.match(/\[net\] stand-in (GET|POST) /g) || []).length;
check(reqs === 5, `each request to a stand-in logged (${reqs} of 5; example.com has none)`);
if (failed) console.log(out);

// Adafruit IO, as the Pico W guide uses it (adafruit_io's IO_HTTP), on a Pico 2 W with an AHT20 on GP0
// and GP1 (the custom board's parts catalog, read through adafruit_ahtx0): a feed that isn't there
// (404, so the guide makes it), made, sent to, read back; and the key checked.
const drive2 = await tempDir('standins-io-');
await mkdir(path.join(drive2, 'lib'));
// (adafruit_io's adafruit_minimqtt needs adafruit_ticks, adafruit_ahtx0 adafruit_register: the Pico 2 W's real firmware
// freezes none)
for (const l of ['adafruit_requests.py', 'adafruit_connection_manager.py', 'adafruit_ahtx0.py', 'adafruit_register', 'adafruit_io', 'adafruit_ticks.py']) await cp(path.join(lib, l), path.join(drive2, 'lib', l), { recursive: true });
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

// The ChatGPT guide's pieces: OpenAI's chat completions, streamed as the guide reads them (line by line
// from iter_content, "data:" events, the tokens in choices[0].delta.content, [DONE]) and not, and
// without a key; and an SSD1306 OLED on the Pico 2 W's STEMMA I2C, through i2cdisplaybus and
// adafruit_displayio_ssd1306, read back pixel by pixel.
const drive3 = await tempDir('standins-ai-');
await mkdir(path.join(drive3, 'lib'));
for (const l of ['adafruit_requests.py', 'adafruit_connection_manager.py', 'adafruit_displayio_ssd1306.py']) await cp(path.join(lib, l), path.join(drive3, 'lib', l));
const ai = new Simulator({ board: 'raspberry_pi_pico2_w', drive: drive3, network: { backend: 'standins' },
    custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W with an OLED', base: 'raspberry_pi_pico2_w', parts: [{ id: 'oled', type: 'ssd1306' }] } });
await ai.start();
await ai.writeDriveFile('settings.toml', 'CIRCUITPY_WIFI_SSID = "simnet"\nCIRCUITPY_WIFI_PASSWORD = "simpassword"\n');
await ai.writeDriveFile('t.py', [
    'import os, json, board, displayio, i2cdisplaybus, wifi, socketpool, ssl, adafruit_requests, adafruit_displayio_ssd1306',
    'displayio.release_displays()',
    'display = adafruit_displayio_ssd1306.SSD1306(i2cdisplaybus.I2CDisplayBus(board.STEMMA_I2C(), device_address=0x3D, reset=board.GP9), width=128, height=64)',
    'g = displayio.Group(); bm = displayio.Bitmap(64, 64, 2); pal = displayio.Palette(2); pal[1] = 0xFFFFFF; bm.fill(1)',
    'g.append(displayio.TileGrid(bm, pixel_shader=pal)); display.root_group = g; display.refresh()',
    'import time; print("drawn"); time.sleep(1)',      // (read while it runs: at its end the screen shows the terminal, as on a board)
    'wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))',
    'requests = adafruit_requests.Session(socketpool.SocketPool(wifi.radio), ssl.create_default_context())',
    'url = "https://api.openai.com/v1/chat/completions"',
    'ask = {"model": "gpt-3.5-turbo", "messages": [{"role": "user", "content": "Name a superpower"}]}',
    'print("no key:", requests.post(url, json=ask).status_code)',
    'key = {"Authorization": "Bearer k"}',
    'print("whole:", requests.post(url, json=ask, headers=key).json()["choices"][0]["message"]["content"][:24])',
    'ask["stream"] = True',
    'tokens, line, done = [], b"", False',
    'with requests.post(url, json=ask, headers=key) as r:',
    '    for c in r.iter_content():',
    '        if c != b"\\n":',
    '            line += c',
    '            continue',
    '        t, line = line.decode(), b""',
    '        if t.startswith("data: [DONE]"):',
    '            done = True',
    '            break',
    '        if t.startswith("data:"):',
    '            tokens.append(json.loads(t[5:])["choices"][0]["delta"].get("content", ""))',
    'text = "".join(tokens)',
    'print("streamed:", done, len(tokens) > 10, "Name a superpower" in text)',
    'print("done")',
].join('\n'));
ai.runFile('/t.py');
await ai.waitFor({ timeoutMs: 30000, minMs: 50, pattern: /drawn|Error|Traceback/ });
const oled = ai.devices.custom.oled;
const lit = (x0, x1) => { let n = 0; for (let y = 0; y < 64; y++) for (let x = x0; x < x1; x++) n += oled.pixel(x, y) ? 1 : 0; return n; };
const [left, right] = [lit(0, 64), lit(64, 128)];          // while the program runs (it waits a second)
await ai.waitFor({ timeoutMs: 30000, minMs: 50, until: () => ai.state().phase !== 'code' });
const out3 = ai.readConsole({ all: true });
ai.close();
check(left === 4096 && right === 0, `an SSD1306 on STEMMA I2C (0x3D), through i2cdisplaybus and adafruit_displayio_ssd1306: a white 64x64 square at the left, upright (lit: left ${left} of 4096, right ${right})`);
check(/no key: 401/.test(out3), 'OpenAI without its key: 401');
check(/whole: This is an offline answ/.test(out3), 'OpenAI, not streamed: one chat.completion, its message read');
check(/streamed: True True True/.test(out3), 'OpenAI streamed: server-sent events read line by line, as the guide does: the tokens, the question quoted, [DONE]');
check(/\bdone\b/.test(out3), 'the OpenAI and OLED program finished');
if (!/\bdone\b/.test(out3) || !/streamed: True True True/.test(out3)) console.log(out3);

// NTP and Azure IoT (the Pico W Azure IoT Central guide's pieces): adafruit_ntp's datetime, a property
// whose getter runs from C (its lookup and its UDP exchange answered at once by the stand-ins, so
// they're there without JSPI too), setting the board's clock to the computer's; and adafruit_azureiot
// with an ssl_context (the guide's fix), provisioned over MQTT, connected to the
// hub, its telemetry received and kept by the hub's stand-in.
const drive4 = await tempDir('standins-azure-');
await mkdir(path.join(drive4, 'lib'));
for (const l of ['adafruit_ntp.py', 'adafruit_azureiot', 'adafruit_minimqtt', 'adafruit_logging.py', 'adafruit_ahtx0.py', 'adafruit_register', 'adafruit_connection_manager.py', 'adafruit_ticks.py', 'adafruit_binascii.py']) {
    await cp(path.join(lib, l), path.join(drive4, 'lib', l), { recursive: true }).catch(() => {});
}
const az = new Simulator({ board: 'raspberry_pi_pico2_w', drive: drive4, network: { backend: 'standins' },
    custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W with an AHT20', base: 'raspberry_pi_pico2_w', parts: [{ id: 'aht20', type: 'aht20', i2c: { scl: 'GP1', sda: 'GP0' } }] } });
await az.start();
await az.writeDriveFile('settings.toml', 'CIRCUITPY_WIFI_SSID = "simnet"\nCIRCUITPY_WIFI_PASSWORD = "simpassword"\n');
await az.writeDriveFile('t.py', [
    'import os, json, time, rtc, ssl, board, busio, wifi, socketpool, adafruit_ntp, adafruit_ahtx0',
    'from adafruit_azureiot import IoTCentralDevice',
    'wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))',
    'pool = socketpool.SocketPool(wifi.radio)',
    'rtc.RTC().datetime = adafruit_ntp.NTP(pool).datetime',
    'print("year:", time.localtime().tm_year, "epoch:", time.time())',
    'aht = adafruit_ahtx0.AHTx0(busio.I2C(board.GP1, board.GP0))',
    'device = IoTCentralDevice(pool, ssl.create_default_context(), "0ne00ABCDEF", "picow", "c3RhbmQtaW4ga2V5IGZvciB0aGUgc2ltdWxhdG9yIQ==")',
    'device.connect()',
    'print("connected:", device.is_connected())',
    'device.send_telemetry(json.dumps({"Temperature": round(aht.temperature, 1), "Humidity": round(aht.relative_humidity, 1)}))',
    'print("done")',
].join('\n'));
az.runFile('/t.py');
await az.waitFor({ timeoutMs: 40000, minMs: 50, until: () => az.state().phase !== 'code' });
const out4 = az.readConsole({ all: true });
const hub = az.network.backend.state['Azure IoT hub (MQTT)'] || {};
az.close();
const epoch = Number((out4.match(/epoch: (\d+)/) || [])[1]);
check(Math.abs(epoch - Date.now() / 1000) < 120, `NTP through adafruit_ntp's datetime (a getter, run from C): the board's clock set to the computer's (epoch ${epoch}; ${out4.match(/year: \d+/)?.[0]})`);
check(/\[net\] stand-in udp 0\.adafruit\.pool\.ntp\.org:123 -> 48 B/.test(out4), 'the NTP request and reply: 48 bytes each way, logged');
check(/MQTT connect picow -> accepted[\s\S]*MQTT connect picow -> accepted/.test(out4) && /connected: True/.test(out4), 'Azure: provisioned over MQTT, then connected to the assigned hub');
check((hub.telemetry || []).some((t) => t.device === 'picow' && /"Temperature": 22\.0/.test(t.payload) && /"Humidity": 45\.0/.test(t.payload)), `Azure: the AHT20's telemetry received and kept by the hub (${JSON.stringify((hub.telemetry || []).map((t) => t.payload))})`);
check(/\bdone\b/.test(out4), 'the NTP and Azure program finished');
if (!/\bdone\b/.test(out4) || failed) console.log(out4);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
