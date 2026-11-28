// A program as a server, on the simulated Pico 2 W: socketpool's bind, listen and accept, with the
// network bridge's visitors (visit(port): the page, MCP, a test) as browsers on the board's Wi-Fi
// network.  adafruit_httpserver (the bundle's: CPWASM_BUNDLE_LIB), as the Pico W HTTP Server guide
// uses it; a raw socket server; and listen refused with the network off, as on a board.
//   node sim_tests/net/test_server.mjs     (from ports/wasm, after building the Pico 2 W)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, cp } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('FAIL CPWASM_BUNDLE_LIB is not set (the Adafruit bundle\'s lib/, for adafruit_httpserver)'); process.exit(1); }
const WIFI = 'CIRCUITPY_WIFI_SSID = "simnet"\nCIRCUITPY_WIFI_PASSWORD = "simpassword"\n';
const show = (r) => r.split('\r\n').filter((l) => /^HTTP|<p>/.test(l)).join(' ');

// adafruit_httpserver: a page, a form, its own log.
const drive = await tempDir('server-');
await mkdir(path.join(drive, 'lib'));
await cp(path.join(lib, 'adafruit_httpserver'), path.join(drive, 'lib', 'adafruit_httpserver'), { recursive: true });
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, network: { backend: 'standins' } });
await sim.start();
await sim.writeDriveFile('settings.toml', WIFI);
await sim.writeDriveFile('t.py', [
    'import os, wifi, socketpool',
    'from adafruit_httpserver import Server, Request, Response, POST',
    'wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))',
    'server = Server(socketpool.SocketPool(wifi.radio), "/static", debug=True)',
    'state = {"led": False}',
    'def page(request):',
    '    return Response(request, "<p>LED is %s</p>" % ("on" if state["led"] else "off"), content_type="text/html")',
    '@server.route("/")',
    'def base(request: Request):',
    '    return page(request)',
    '@server.route("/", POST)',
    'def press(request: Request):',
    '    state["led"] = "ON" in request.raw_request.decode("utf8")',
    '    return page(request)',
    'server.start(str(wifi.radio.ipv4_address), port=80)',
    'print("serving")',
    'while True:',
    '    server.poll()',
].join('\n'));
sim.runFile('/t.py');
await sim.waitFor({ timeoutMs: 20000, minMs: 50, pattern: /serving|Error|Traceback/ });
check(JSON.stringify(sim.network.listening()) === '[80]', `the program listens on port 80 (${JSON.stringify(sim.network.listening())})`);
const get = sim.network.visit(80);
get.send('GET / HTTP/1.1\r\nHost: 192.168.4.2\r\n\r\n');
const r1 = await get.response(8000).catch((e) => e.message);
check(show(r1) === 'HTTP/1.1 200 OK <p>LED is off</p>', `a visitor's GET: the page (${show(r1) || r1.slice(0, 80)})`);
const body = 'LED+ON=ON';
const post = sim.network.visit(80);
post.send(`POST / HTTP/1.1\r\nHost: 192.168.4.2\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
const r2 = await post.response(8000).catch((e) => e.message);
check(show(r2) === 'HTTP/1.1 200 OK <p>LED is on</p>', `a visitor's POST: the form handled, the LED on (${show(r2) || r2.slice(0, 80)})`);
check(sim.network.visit(81) === null, 'a port nothing listens on: refused (null)');
// (adafruit_httpserver prints a request's log line after it has sent the response (Server.poll: response._send(),
// then _debug_response_sent), on a board as here: a visitor can have the answer before the line is printed.)
await sim.waitFor({ timeoutMs: 3000, until: () => /"POST \/" .* "200 OK"/.test(sim.readConsole({ all: true })) });
const log = sim.readConsole({ all: true });
check(/"GET \/" .* "200 OK"/.test(log) && /"POST \/" .* "200 OK"/.test(log), 'adafruit_httpserver\'s own log shows both requests');
sim.close();

// A raw socket server: a non-blocking accept with no one waiting raises EAGAIN; a blocking one waits
// for the visitor; what's sent comes back; and with the network off, listen is refused.
const raw = (net) => [
    'import os, wifi, socketpool, errno',
    ...(net ? ['wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))'] : []),
    'pool = socketpool.SocketPool(wifi.radio)',
    's = pool.socket(pool.AF_INET, pool.SOCK_STREAM)',
    's.bind(("0.0.0.0", 7))',
    'try:',
    '    s.listen(1)',
    'except OSError as e:',
    '    print("listen refused:", e.errno == errno.EHOSTUNREACH)',
    '    raise SystemExit',
    's.setblocking(False)',
    'try:',
    '    s.accept()',
    'except OSError as e:',
    '    print("nobody yet:", e.errno == errno.EAGAIN)',
    's.setblocking(True)',
    'print("waiting")',
    'conn, addr = s.accept()',
    'buf = bytearray(64)',
    'n = conn.recv_into(buf)',
    'conn.send(b"echo: " + buf[:n])',
    'conn.close(); s.close()',
    'print("served", addr[0])',
].join('\n');
const drive2 = await tempDir('server-raw-');
const sim2 = new Simulator({ board: 'raspberry_pi_pico2_w', drive: drive2, network: { backend: 'standins' } });
await sim2.start();
await sim2.writeDriveFile('settings.toml', WIFI);
await sim2.writeDriveFile('t.py', raw(true));
sim2.runFile('/t.py');
await sim2.waitFor({ timeoutMs: 20000, minMs: 50, pattern: /waiting|Error|Traceback/ });
await new Promise((r) => setTimeout(r, 300));                   // it waits in accept meanwhile
const echo = sim2.network.visit(7);
echo.send('hello');
const r3 = await echo.response(8000).catch((e) => e.message);
await sim2.waitFor({ timeoutMs: 10000, minMs: 50, until: () => sim2.state().phase !== 'code' });
const out2 = sim2.readConsole({ all: true });
const afterClose = JSON.stringify(sim2.network.listening());
sim2.close();
check(/nobody yet: True/.test(out2), 'a non-blocking accept with nobody waiting raises EAGAIN');
check(r3 === 'echo: hello', `a blocking accept waits for the visitor; what it sent comes back (${JSON.stringify(r3)})`);
check(/served 192\.168\.4\.10/.test(out2) && echo.closed, 'the connection closed by the program; accept gave the visitor\'s address');
check(afterClose === '[]', `the listening socket closed by the program's s.close() (listening: ${afterClose})`);

const drive3 = await tempDir('server-off-');
const sim3 = new Simulator({ board: 'raspberry_pi_pico2_w', drive: drive3 });
await sim3.start();
await sim3.writeDriveFile('t.py', raw(false));
sim3.runFile('/t.py');
await sim3.waitFor({ timeoutMs: 10000, minMs: 50, until: () => sim3.state().phase !== 'code' });
const out3 = sim3.readConsole({ all: true });
sim3.close();
check(/listen refused: True/.test(out3), 'with the network off (no Wi-Fi), listen is refused (EHOSTUNREACH), as on a board');

if (failed) { console.log(log); console.log(out2); console.log(out3); }
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
