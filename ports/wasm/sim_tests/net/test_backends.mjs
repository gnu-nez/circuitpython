// The network bridge's backends end to end, in Node, on the simulated MagTag:
// Node (direct), the local relay (as a browser page uses it), and the fetch()
// fallback, each running the same program: Wi-Fi, an HTTP GET through
// adafruit_requests, an NTP query over UDP (Node and relay), and a blocked
// host.  Also: the network off (the default), and on with the relay down.
//   node sim_tests/net/test_backends.mjs     (from ports/wasm, after building the MagTag)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import http from 'node:http';
import dgram from 'node:dgram';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';
import { startRelay } from '../../tools/netrelay.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const web = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`hello ${req.method} ${req.url}`); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const ntp = dgram.createSocket('udp4');
ntp.on('message', (msg, rinfo) => {        // an NTP server: transmit time 2026-11-07 12:00:00 UTC
    const reply = Buffer.alloc(48); reply[0] = 0x24; reply.writeUInt32BE(Math.floor(Date.UTC(2026, 10, 7, 12) / 1000) + 2208988800, 40);
    ntp.send(reply, rinfo.port, rinfo.address);
});
await new Promise((r) => ntp.bind(0, '127.0.0.1', r));
const relay = await startRelay({ port: 0, allow: ['127.0.0.1'], log: () => {} });

const program = (udp) => [
    'import wifi, socketpool, struct, adafruit_requests',
    'try:',
    '    wifi.radio.connect("test-ap", "secret-password")',
    'except ConnectionError as e:',
    '    print("wifi:", e)',
    'pool = socketpool.SocketPool(wifi.radio)',
    'requests = adafruit_requests.Session(pool)',
    'try:',
    `    print("http:", requests.get("http://127.0.0.1:${web.address().port}/magtag").text)`,
    'except Exception as e:',
    '    print("http failed:", type(e).__name__)',
    ...(udp ? [
        's = pool.socket(pool.AF_INET, pool.SOCK_DGRAM)',
        's.settimeout(5)',
        'packet = bytearray(48); packet[0] = 0x1B',
        `s.sendto(packet, ("127.0.0.1", ${ntp.address().port}))`,
        'buf = bytearray(48); s.recv_into(buf)',
        'print("ntp:", struct.unpack_from("!I", buf, 40)[0] - 2208988800)',
    ] : []),
    'try:',
    '    requests.get("http://example.com/")',
    'except Exception as e:',
    '    print("example.com:", type(e).__name__)',
    'print("done")',
].join('\n');

async function run(label, network, udp = true) {
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive: await tempDir('net-'), network });
    await sim.start();
    await sim.writeDriveFile('t.py', program(udp));
    sim.runFile('/t.py');
    await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => sim.state().phase !== 'code' });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
}

const off = await run('off', null, false);
check(/wifi: No network with that ssid/.test(off) && /http failed: OSError/.test(off) && /example\.com: gaierror/.test(off) && /done/.test(off), 'network off (default): no network in range, the program runs to the end');
for (const [label, network, udp] of [
    ['node', { allow: ['127.0.0.1'] }, true],
    ['relay', { backend: 'relay', relayUrl: relay.url, allow: ['127.0.0.1'] }, true],
    ['fetch', { backend: 'fetch', allow: ['127.0.0.1'] }, false],
]) {
    const out = await run(label, network, udp);
    const ok = /http: hello GET \/magtag/.test(out) && (!udp || /ntp: 1794052800/.test(out)) && /example\.com: gaierror/.test(out) && /done/.test(out);
    check(ok, `${label}: HTTP GET${udp ? ', NTP over UDP' : ''}, a host off the allow list blocked`);
    if (!ok) console.log(out);
}
const down = await run('relay down', { backend: 'relay', relayUrl: 'ws://127.0.0.1:9/?token=x', allow: ['127.0.0.1'] }, false);
check(/http failed: OSError/.test(down) && /done/.test(down) && /\[net\] connect 127\.0\.0\.1:\d+: failed/.test(down), 'relay not running: the connection fails, the program runs on, and the log says so');
// MQTT: MiniMQTT (from the Adafruit bundle; set CPWASM_BUNDLE_LIB to its lib/
// folder) against a small local broker, through the Node backend.
if (process.env.CPWASM_BUNDLE_LIB) {
    const net = await import('node:net');
    const { cp: copy } = await import('node:fs/promises');
    const subs = new Map();            // topic -> Set of sockets
    const broker = net.createServer((sock) => {
        let buf = Buffer.alloc(0);
        sock.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            for (;;) {
                if (buf.length < 2) return;
                let len = 0, mul = 1, i = 1;
                for (;; i++) { if (i >= buf.length) return; len += (buf[i] & 127) * mul; mul *= 128; if (!(buf[i] & 128)) break; }
                if (buf.length < i + 1 + len) return;
                const type = buf[0] >> 4, body = buf.subarray(i + 1, i + 1 + len);
                buf = buf.subarray(i + 1 + len);
                if (type === 1) sock.write(Buffer.from([0x20, 2, 0, 0]));                              // CONNECT -> CONNACK
                else if (type === 8) {                                                                // SUBSCRIBE -> SUBACK
                    const topic = body.subarray(4, 4 + body.readUInt16BE(2)).toString();
                    if (!subs.has(topic)) subs.set(topic, new Set());
                    subs.get(topic).add(sock);
                    sock.write(Buffer.from([0x90, 3, body[0], body[1], 0]));
                } else if (type === 3) {                                                              // PUBLISH (QoS 0) -> subscribers
                    const topic = body.subarray(2, 2 + body.readUInt16BE(0)).toString();
                    const packet = Buffer.concat([Buffer.from([0x30, len]), body]);
                    for (const s of subs.get(topic) || []) s.write(packet);
                } else if (type === 12) sock.write(Buffer.from([0xD0, 0]));                           // PINGREQ -> PINGRESP
                else if (type === 14) sock.end();                                                     // DISCONNECT
            }
        });
        sock.on('error', () => {});
    });
    await new Promise((r) => broker.listen(0, '127.0.0.1', r));
    const drive = await tempDir('mqtt-');
    for (const lib of ['adafruit_minimqtt', 'adafruit_ticks.py']) await copy(path.join(process.env.CPWASM_BUNDLE_LIB, lib), path.join(drive, 'lib', lib), { recursive: true });
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive, network: { allow: ['127.0.0.1'] } });
    await sim.start();
    await sim.writeDriveFile('t.py', ['import wifi, socketpool', 'import adafruit_minimqtt.adafruit_minimqtt as MQTT',
        'wifi.radio.connect("test-ap", "secret-password")', 'got = []',
        `mqtt = MQTT.MQTT(broker="127.0.0.1", port=${broker.address().port}, socket_pool=socketpool.SocketPool(wifi.radio), is_ssl=False)`,
        'mqtt.on_message = lambda client, topic, message: got.append((topic, message))',
        'mqtt.connect()', 'mqtt.subscribe("magtag/test")', 'mqtt.publish("magtag/test", "hello mqtt")',
        'for _ in range(10):', '    mqtt.loop(2)', '    if got:', '        break',
        'print("mqtt:", got)', 'mqtt.disconnect()'].join('\n'));
    sim.runFile('/t.py');
    await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => sim.state().phase !== 'code' });
    const out = sim.readConsole({ all: true });
    sim.close(); broker.close();
    check(/mqtt: \[\('magtag\/test', 'hello mqtt'\)\]/.test(out), 'MQTT: MiniMQTT connects, subscribes, publishes and receives its message');
    if (!/mqtt: \[\(/.test(out)) console.log(out.split('\n').slice(-12).join('\n'));
} else {
    console.log('SKIP MQTT (set CPWASM_BUNDLE_LIB to an Adafruit bundle lib/ folder)');
}

// The PyPortal: the same through its ESP32 coprocessor (adafruit_esp32spi,
// frozen on the board), on the Node backend and through the relay.
for (const [label, network] of [['PyPortal ESP32, node', { allow: ['127.0.0.1'] }], ['PyPortal ESP32, relay', { backend: 'relay', relayUrl: relay.url, allow: ['127.0.0.1'] }]]) {
    const sim = new Simulator({ board: 'adafruit_pyportal', drive: await tempDir('pp-'), network });
    await sim.start();
    await sim.writeDriveFile('t.py', [
        'import board, busio, adafruit_connection_manager, adafruit_requests',
        'from digitalio import DigitalInOut',
        'from adafruit_esp32spi import adafruit_esp32spi',
        'esp = adafruit_esp32spi.ESP_SPIcontrol(busio.SPI(board.SCK, board.MOSI, board.MISO), DigitalInOut(board.ESP_CS), DigitalInOut(board.ESP_BUSY), DigitalInOut(board.ESP_RESET))',
        'esp.connect_AP("test-ap", "secret")',
        'print("ip", esp.pretty_ip(esp.ip_address))',
        'pool = adafruit_connection_manager.get_radio_socketpool(esp)',
        'requests = adafruit_requests.Session(pool, adafruit_connection_manager.get_radio_ssl_context(esp))',
        `print("http:", requests.get("http://127.0.0.1:${web.address().port}/pyportal").text)`,
        'try:',
        '    requests.get("http://example.com/")',
        'except Exception as e:',
        '    print("example.com:", type(e).__name__)',
        'print("time ok", esp.get_time()[0] > 1700000000)',
        'print("done")'].join('\n'));
    sim.runFile('/t.py');
    await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => sim.state().phase !== 'code' });
    const out = sim.readConsole({ all: true });
    sim.close();
    const ok = /ip 192\.168\.4\.3/.test(out) && /http: hello GET \/pyportal/.test(out) && /example\.com: \w+/.test(out) && /time ok True/.test(out) && /done/.test(out);
    check(ok, `${label}: Wi-Fi, an adafruit_requests GET, a host off the allow list refused, the time`);
    if (!ok) console.log(out.split('\n').slice(-15).join('\n'));
}

// The opt-in holds below the Python layer too: a bridge that isn't enabled
// never asks its backend for anything, whichever backend it has.
{
    const { NetworkBridge } = await import('../../js/net/bridge.mjs');
    const { fetchBackend } = await import('../../js/net/fetch-http.mjs');
    let calls = 0;
    const spy = fetchBackend({ fetchImpl: () => { calls++; return Promise.reject(new Error('no')); } });
    const watched = { name: 'spy', resolve: (h) => { calls++; return spy.resolve(h); }, open: (r, ev) => { calls++; return spy.open(r, ev); } };
    const bridge = new NetworkBridge({ enabled: false, backend: watched });
    bridge.resolve('example.com'); bridge.open('tcp', 'example.com', 80, false, null); bridge.open('tcp', '93.184.216.34', 443, true, 'example.com');
    await new Promise((r) => setTimeout(r, 50));
    check(calls === 0, 'a bridge that is off never calls its backend (fetch included)');
}
relay.close(); web.close(); ntp.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
