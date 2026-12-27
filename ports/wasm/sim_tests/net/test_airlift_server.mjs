// A program as a server on an AirLift board (js/devices/esp32spi.mjs: START_SERVER_TCP, a server's AVAIL_DATA_TCP
// accepting its clients, GET_REMOTE_DATA): adafruit_httpserver over adafruit_esp32spi's socketpool, with the network
// bridge's visitors (visit(port): the page, MCP, a test) as browsers on the board's Wi-Fi network.  On the PyPortal
// (adafruit_esp32spi on its own pins) and the Fruit Jam (through the core: _airlift.init(), then ESP_SPIcontrol()).
// A raw server too: accept() before anyone comes, the visitor's address, what's sent coming back, and a second
// server on the same port refused.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/net/test_airlift_server.mjs   (from ports/wasm, the PyPortal and Fruit Jam built)
import path from 'node:path';
import { cpSync } from 'node:fs';
import { tempDir } from '../tmpdir.mjs';
import { Simulator } from '../../mcp/simulator.mjs';

const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };
const show = (r) => r.split('\r\n').filter((l) => /^HTTP|<p>/.test(l)).join(' ');

const ESP = {
    adafruit_pyportal: [
        'import board, busio',
        'from digitalio import DigitalInOut',
        'from adafruit_esp32spi import adafruit_esp32spi',
        'esp = adafruit_esp32spi.ESP_SPIcontrol(busio.SPI(board.SCK, board.MOSI, board.MISO), DigitalInOut(board.ESP_CS), DigitalInOut(board.ESP_BUSY), DigitalInOut(board.ESP_RESET))',
    ],
    adafruit_fruit_jam: [
        'import _airlift',
        'from adafruit_esp32spi import adafruit_esp32spi',
        '_airlift.init()',
        'esp = adafruit_esp32spi.ESP_SPIcontrol()',
    ],
};

for (const board of ['adafruit_pyportal', 'adafruit_fruit_jam']) {
    const drive = await tempDir('airlift-server-');
    for (const l of ['adafruit_esp32spi', 'adafruit_httpserver', 'adafruit_bus_device', 'adafruit_tlv320.py']) cpSync(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
    const sim = new Simulator({ board, drive, network: { backend: 'standins' } });
    await sim.start();

    // adafruit_httpserver: a page.
    await sim.writeDriveFile('t.py', [
        ...ESP[board],
        'import adafruit_esp32spi.adafruit_esp32spi_socketpool as socketpool',
        'from adafruit_httpserver import Server, Request, Response',
        'esp.connect_AP("simnet", "simpassword")',
        'server = Server(socketpool.SocketPool(esp), "/static", debug=True)',
        '@server.route("/")',
        'def base(request: Request):',
        `    return Response(request, "<p>hello from the ${board}</p>", content_type="text/html")`,
        'server.start(esp.pretty_ip(esp.ip_address), port=80)',
        'print("serving")',
        'while True:',
        '    server.poll()',
    ].join('\n'));
    sim.runFile('/t.py');
    await sim.waitFor({ timeoutMs: 30000, minMs: 50, pattern: /serving|Error|Traceback/ });
    check(JSON.stringify(sim.network.listening()) === '[80]', `${board}: the program listens on port 80 through the ESP32 (${JSON.stringify(sim.network.listening())})`, sim.readConsole({ all: true }));
    for (const n of [1, 2]) {
        const get = sim.network.visit(80);
        get?.send('GET / HTTP/1.1\r\nHost: 192.168.4.2\r\n\r\n');
        const r = get ? await get.response(10000).catch((e) => e.message) : 'refused';
        check(show(r) === `HTTP/1.1 200 OK <p>hello from the ${board}</p>`, `${board}: visitor ${n}'s GET: the page (${show(r) || r.slice(0, 100)})`);
    }
    await sim.waitFor({ timeoutMs: 3000, until: () => (sim.readConsole({ all: true }).match(/"GET \/" .* "200 OK"/g) || []).length >= 2 });
    check((sim.readConsole({ all: true }).match(/"GET \/" .* "200 OK"/g) || []).length >= 2, `${board}: adafruit_httpserver's own log shows both requests`, sim.readConsole({ all: true }));
    sim.interrupt();
    await sim.waitFor({ timeoutMs: 5000, until: () => sim.state().phase !== 'code' });
    check(sim.state().phase !== 'code', `${board}: Ctrl-C stops the server's loop`);

    // A raw server: accept with no one there, then a visitor, its address, an echo; the same port again refused.
    await sim.writeDriveFile('r.py', [
        ...ESP[board],
        'import time, adafruit_esp32spi.adafruit_esp32spi_socketpool as socketpool',
        'esp.connect_AP("simnet", "simpassword")',
        'pool = socketpool.SocketPool(esp)',
        's = pool.socket()',
        's.bind((esp.pretty_ip(esp.ip_address), 7))',
        's.listen(1)',
        'try:',
        '    s.accept()',
        'except OSError as e:',
        '    print("nobody yet", e)',
        'print("listening")',
        'while True:',
        '    try:',
        '        c, addr = s.accept()',
        '        break',
        '    except OSError:',
        '        time.sleep(0.01)',
        'print("from", addr[0])',
        'buf = bytearray(16)',
        'while True:',
        '    n = c.recv_into(buf)',
        '    if n:',
        '        break',
        '    time.sleep(0.01)',
        'c.send(b"echo " + bytes(buf[:n]))',
        'c.close()',
        't = pool.socket()',
        't.bind((esp.pretty_ip(esp.ip_address), 7))',
        'try:',
        '    t.listen(1)',
        'except OSError as e:',
        '    print("same port:", e)',
        'print("done")',
    ].join('\n'));
    const mark = sim.log.length, since = () => sim.log.slice(mark);
    sim.runFile('/r.py');
    await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => /listening|Error|Traceback/.test(since()) });
    const ports = JSON.stringify(sim.network.listening());
    const v = sim.network.visit(7, { from: '192.168.4.23' });
    v?.send('ping');
    await sim.waitFor({ timeoutMs: 15000, until: () => /done|Traceback/.test(since()) });
    const out = since();
    check(ports === '[7]', `${board}: the next program's server alone listens (${ports}): the first's went with the ESP32's reset`);
    check(/nobody yet/.test(out), `${board}: accept() with no one waiting raises OSError (adafruit_esp32spi's ECONNRESET)`, out);
    check(/from 192\.168\.4\.23/.test(out), `${board}: the visitor's address, from GET_REMOTE_DATA`, out);
    check(v && new TextDecoder().decode(v.bytes()) === 'echo ping' && v.closed, `${board}: what the visitor sent comes back, and the program closes the connection (${v ? JSON.stringify(new TextDecoder().decode(v.bytes())) : 'refused'})`);
    check(/same port: Could not start server/.test(out), `${board}: a second server on the same port: "Could not start server"`, out);
    sim.close();
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
