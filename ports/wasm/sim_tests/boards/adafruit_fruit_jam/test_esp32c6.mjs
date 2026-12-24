// The Fruit Jam's ESP32-C6 (nina-fw 3.4.0's fruitjam_c6 build, js/devices/esp32spi.mjs) on board.SPI() with ESP_CS,
// ESP_BUSY, ESP_RESET (PERIPH_RESET, shared with the DAC) and ESP_IRQ: adafruit_esp32spi given its pins, as the Fruit
// Jam library makes it without web workflow; through the core (_airlift.init(), then ESP_SPIcontrol() with no pins:
// CircuitPython's own shared-module/_airlift over the simulated SPI bus); an HTTP GET through adafruit_requests and the
// network bridge; ESP_IRQ high while a socket has unread data; nina-fw's six sockets; the sockets a program leaves open
// closed when it ends (main.c's airlift_user_reset); a reset through ESP_RESET resetting the DAC too; socketpool's
// SocketPool refusing Python's networks; name lookups as nina-fw does them (REQ_HOST_BY_NAME answers 1 or 0), and on
// a host without JSPI, through the core, a stand-in address whose connections go by name (modules/network_sim/README.md).
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/boards/adafruit_fruit_jam/test_esp32c6.mjs   (from ports/wasm, the Fruit Jam built)
import path from 'node:path';
import http from 'node:http';
import { cpSync } from 'node:fs';
import { tempDir } from '../../tmpdir.mjs';
import { Simulator } from '../../../mcp/simulator.mjs';

const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }
let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

// A web server on this machine, the one host the bridge lets the board reach.
const web = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`hello ${req.method} ${req.url}`); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${web.address().port}`;

async function board(network, { jspi = true } = {}) {
    const drive = await tempDir('fruit-jam-esp32c6-');
    for (const l of ['adafruit_esp32spi', 'adafruit_requests.py', 'adafruit_connection_manager.py', 'adafruit_bus_device', 'adafruit_tlv320.py']) {
        cpSync(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true });
    }
    const sim = new Simulator({ board: 'adafruit_fruit_jam', drive, network, jspi });
    await sim.start();
    return sim;
}
async function run(sim, lines, { during = null } = {}) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    sim.readConsole();
    sim.runFile('/t.py');
    if (during) await during(sim);
    await sim.waitFor({ timeoutMs: 60000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}
const WITH_PINS = [
    'import board, adafruit_connection_manager, adafruit_requests',
    'from digitalio import DigitalInOut',
    'from adafruit_esp32spi import adafruit_esp32spi',
    'esp = adafruit_esp32spi.ESP_SPIcontrol(board.SPI(), DigitalInOut(board.ESP_CS), DigitalInOut(board.ESP_BUSY), DigitalInOut(board.ESP_RESET))',
];
const GET = [
    'esp.connect_AP("test-ap", "secret")',
    'print("ip", esp.pretty_ip(esp.ip_address))',
    'pool = adafruit_connection_manager.get_radio_socketpool(esp)',
    'requests = adafruit_requests.Session(pool, adafruit_connection_manager.get_radio_ssl_context(esp))',
    `print("http:", requests.get("${url}/fruitjam").text)`,
];

// ── Offline: the firmware answers, but finds no network ──
let sim = await board(null);
let out = await run(sim, [...WITH_PINS,
    'print("firmware", esp.firmware_version, "status", esp.status)',
    'print("MAC", ":".join("%02X" % b for b in esp.MAC_address_actual))',
    'try:',
    '    esp.connect_AP("test-ap", "secret", timeout_s=1)',
    'except ConnectionError as e:',
    '    print("connect:", e)',
]);
check(/firmware 3\.4\.0 status 0/.test(out) && /MAC 40:4C:CA/.test(out) && /connect: .*No such ssid/.test(out),
    'adafruit_esp32spi with the pins: nina-fw 3.4.0 answers on board.SPI() (an Espressif MAC); with the network off it finds no access point', out);
sim.close();

// ── Online, with the pins ──
sim = await board({ allow: ['127.0.0.1'] });
out = await run(sim, [...WITH_PINS, ...GET,
    // A request left unread: ESP_IRQ high while its socket has bytes (nina-fw's data-ready line), low once read.
    'import time',
    'irq = DigitalInOut(board.ESP_IRQ)',
    `s = pool.socket(); s.connect(("127.0.0.1", ${web.address().port})); s.send(b"GET /irq HTTP/1.0\\r\\n\\r\\n")`,
    't0 = time.monotonic()',
    'while not irq.value and time.monotonic() - t0 < 3: time.sleep(0.01)',
    'print("irq waiting", irq.value)',
    'buf = bytearray(512)',
    'got = b""',
    'while esp.socket_available(s._socknum):',
    '    got += bytes(buf[:s.recv_into(buf)])',
    'esp.socket_status(s._socknum)',
    'print("irq read", irq.value, got.endswith(b"hello GET /irq"))',
    's.close()',
]);
check(/ip 192\.168\.4\.3/.test(out) && /http: hello GET \/fruitjam/.test(out), 'online with the pins: it joins the simulated access point and an adafruit_requests GET reaches this machine', out);
check(/irq waiting True/.test(out) && /irq read False True/.test(out), 'ESP_IRQ (nina-fw\'s data-ready line): high while a socket has unread data, low once it\'s read', out);
sim.close();

// ── Through the core: _airlift ──
let opened = 0;
sim = await board({ allow: ['127.0.0.1'] });
out = await run(sim, [
    'import board, _airlift, socketpool, digitalio, adafruit_connection_manager, adafruit_requests',
    'from adafruit_esp32spi import adafruit_esp32spi',
    'print("limits", _airlift.MAX_SOCKETS, _airlift.MAX_TRANSFER, _airlift.MAX_READ, "active", _airlift.active())',
    '_airlift.init()',
    'print("active", _airlift.active())',
    'try:',
    '    digitalio.DigitalInOut(board.ESP_CS)',
    'except ValueError as e:',
    '    print("ESP_CS:", e)',
    'esp = adafruit_esp32spi.ESP_SPIcontrol()',
    'print("firmware", esp.firmware_version)',
    ...GET,
    'print("free", [_airlift.transact(0x3F)[0][0] for _ in range(3)])',
    // Five more open (the session's keeps one): all six taken.
    'held = []',
    'for _ in range(5):',
    '    s = pool.socket()',
    `    s.connect(("127.0.0.1", ${web.address().port}))`,
    '    held.append(s)',
    'print("all taken", _airlift.transact(0x3F)[0][0])',
    'try:',
    '    _airlift.transact(0x2E, ((6,),))',
    'except OSError as e:',
    '    print("socket 6:", e)',
    'try:',
    '    socketpool.SocketPool(esp)',
    'except ValueError as e:',
    '    print("SocketPool:", e)',
    // Left open: the program ends with its sockets open.
    'print("left open")',
    'import time',
    'time.sleep(0.5)',
], { during: async (s) => { await s.waitFor({ timeoutMs: 30000, pattern: /left open/ }); opened = s.devices.esp32.sockets.size; } });
check(/limits 6 4092 4086 active False/.test(out) && /active True/.test(out) && /ESP_CS: .*in use/.test(out),
    '_airlift: six sockets, 4092-byte transfers; init() claims the ESP32 (ESP_CS in use)', out);
check(/firmware 3\.4\.0/.test(out) && /ip 192\.168\.4\.3/.test(out) && /http: hello GET \/fruitjam/.test(out),
    'ESP_SPIcontrol() with no pins: its commands through the core (CircuitPython\'s own transport), the same GET', out);
check(/free \[1, 1, 1\]/.test(out) && /all taken 255/.test(out) && /socket 6: \[Errno 9\]/.test(out),
    'nina-fw 3.4.0\'s six sockets (CONFIG_LWIP_MAX_SOCKETS): GET_SOCKET names the first free one without taking it, 255 once all six are open; the core refuses socket 6', out);
check(/SocketPool: Invalid radio/.test(out), 'socketpool.SocketPool takes only the core\'s own network (the web workflow\'s), as on the board', out);
await sim.waitFor({ timeoutMs: 500, minMs: 300 });
check(opened === 6 && sim.devices.esp32.sockets.size === 0, `the program's sockets closed when it ended (main.c's airlift_user_reset): ${opened} open -> ${sim.devices.esp32.sockets.size}`, out);

// The ESP32 stays the core's across programs; its reset (PERIPH_RESET) resets the DAC too.
out = await run(sim, [
    'import board, _airlift, adafruit_tlv320',
    'print("still active", _airlift.active())',
    'dac = adafruit_tlv320.TLV320DAC3100(board.I2C())',
    'dac.dac_volume = -30',
    'print("volume", dac.dac_volume)',
    '_airlift.reset()',
    'print("after reset", dac.dac_volume)',
    '_airlift.release()',
    'print("active", _airlift.active())',
]);
check(/still active True/.test(out) && /volume -30/.test(out) && /after reset 0\.0/.test(out) && /active False/.test(out) && sim.devices.dac.resets >= 1,
    '_airlift.reset() pulls ESP_RESET (PERIPH_RESET) low: the DAC is reset with the ESP32 (its volume back to 0 dB); release() gives the pins back', out);
sim.close();

// ── Name lookups: nina-fw's REQ_HOST_BY_NAME looks the name up before it answers (1 or 0), BUSY high meanwhile ──
// Through the core, CircuitPython's _airlift transport waits for BUSY in C.  With JSPI the host runs the lookup
// meanwhile; without (Node 22, Safari) it can't, so after a moment the ESP32 answers with a stand-in address whose
// connections go by name: the GET still works, in under a second rather than at the transport's 10 s timeout.
const LOOKUP = (core) => [
    'import time, board, adafruit_connection_manager, adafruit_requests',
    'from adafruit_esp32spi import adafruit_esp32spi',
    ...(core ? ['import _airlift', '_airlift.init()', 'esp = adafruit_esp32spi.ESP_SPIcontrol()']
        : ['from digitalio import DigitalInOut',
            'esp = adafruit_esp32spi.ESP_SPIcontrol(board.SPI(), DigitalInOut(board.ESP_CS), DigitalInOut(board.ESP_BUSY), DigitalInOut(board.ESP_RESET))']),
    'esp.connect_AP("test-ap", "secret")',
    't0 = time.monotonic()',
    'ip = esp.get_host_by_name("localhost")',
    'print("lookup", esp.pretty_ip(ip), time.monotonic() - t0 < 2)',
    'pool = adafruit_connection_manager.get_radio_socketpool(esp)',
    'requests = adafruit_requests.Session(pool, adafruit_connection_manager.get_radio_ssl_context(esp))',
    `print("http:", requests.get("http://localhost:${web.address().port}/byname").text)`,
    'print("again", esp.pretty_ip(esp.get_host_by_name("localhost")))',
    'try:',
    '    print("unknown answered", esp.pretty_ip(esp.get_host_by_name("no-such-host.invalid")))',
    'except ConnectionError as e:',
    '    print("unknown:", e)',
    ...(core ? ['_airlift.release()'] : []),
];
const NAMES = { allow: ['127.0.0.1', 'localhost'] };
for (const [core, jspi] of [[true, true], [true, false], [false, false]]) {
    sim = await board(NAMES, { jspi });
    // (JSPI asked for, on an engine without it, Node 22: the board runs as without.)
    const suspends = sim.jspiActive;
    const label = `${core ? 'through the core' : 'with the pins'}, ${suspends ? 'with JSPI' : jspi ? 'without JSPI (this engine has none)' : 'without JSPI'}`;
    const t0 = Date.now();
    out = await run(sim, LOOKUP(core));
    const took = Date.now() - t0;
    sim.close();
    const http = /http: hello GET \/byname/.test(out);
    // (no-such-host.invalid isn't on the allow list: the bridge refuses it at once, so it's refused in every case.)
    if (core && !suspends) {
        check(/lookup 10\.73\.0\.0 True/.test(out) && /answered with a stand-in address/.test(out) && http && /again 127\.0\.0\.1/.test(out)
            && /unknown: Failed to request hostname/.test(out) && took < 8000,
            `${label}: "localhost" answered with a stand-in address in a moment (the board waits in C), the GET by name works; asked again, the real answer, which came meanwhile (${took} ms in all)`, out);
    } else {
        check(/lookup 127\.0\.0\.1 True/.test(out) && http && /again 127\.0\.0\.1/.test(out) && /unknown: Failed to request hostname/.test(out),
            `${label}: "localhost" looked up (127.0.0.1), the GET by name; a refused name refused at REQ_HOST_BY_NAME, as nina-fw answers 0`, out);
    }
}
web.close();

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
