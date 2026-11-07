// The network bridge's backends end to end, in Node, on the simulated MagTag:
// Node (direct), the local relay (as a browser page uses it), and the fetch()
// fallback, each running the same program: Wi-Fi, an HTTP GET through
// adafruit_requests, an NTP query over UDP (Node and relay), and a blocked
// host.  Also: the network off (the default), and on with the relay down.
//   node sim_tests/net/test_backends.mjs     (from ports/wasm, after building the MagTag)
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
    '    wifi.radio.connect("test-ap", "secret")',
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
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive: await mkdtemp(path.join(os.tmpdir(), 'net-')), network });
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
relay.close(); web.close(); ntp.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
