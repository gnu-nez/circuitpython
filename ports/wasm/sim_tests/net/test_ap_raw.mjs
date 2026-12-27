// The board's own access point, raw sockets and ping (modules/network_sim: wifi.py, socketpool.py; README.md), on the
// MagTag (the ESP port's rules) and the Pico 2 W (the RP2's):
// - start_ap's refusals (CircuitPython's: the SSID's length, the password's, AuthMode.OPEN with one; the port's: a
//   channel past 13), then the access point up at 192.168.4.1, a server on it taking a visitor's connection with the
//   network off, and stopped (its addresses gone, a server refused again with no network);
// - a raw ICMP socket: an echo request answered 20 ms later with the whole IPv4 packet (version 4, protocol 1, an echo
//   reply with the request's id, sequence and data, both checksums right) from the address pinged; nothing more
//   waiting (EAGAIN); another ICMP message unanswered (ETIMEDOUT); offline, EHOSTUNREACH;
// - wifi.radio.ping(): 20 ms connected, None with a shorter timeout and offline.
//   node sim_tests/net/test_ap_raw.mjs   (from ports/wasm, the MagTag and Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

const AP = `import wifi, socketpool
r = wifi.radio
print("before", r.ap_active, r.ipv4_address_ap, r.stations_ap)
for args, kw in ((("",), {}), (("x", "short"), {}), (("x", "password1"), {"authmode": (wifi.AuthMode.OPEN,)}), (("x", "password1"), {"channel": 14})):
    try:
        r.start_ap(*args, **kw)
    except ValueError as e:
        print("refused", e)
r.start_ap("simboard", "password1")
print("ap", r.ap_active, r.ipv4_address_ap, r.ipv4_gateway_ap, r.ipv4_subnet_ap, r.stations_ap, r.connected)
pool = socketpool.SocketPool(r)
s = pool.socket(pool.AF_INET, pool.SOCK_STREAM)
s.bind((str(r.ipv4_address_ap), 80))
s.listen(1)
print("listening")
c, addr = s.accept()
buf = bytearray(64)
n = c.recv_into(buf)
c.send(b"hi " + bytes(buf[:n]))
c.close()
s.close()
r.stop_ap()
print("stopped", r.ap_active, r.ipv4_address_ap)
s2 = pool.socket(pool.AF_INET, pool.SOCK_STREAM)
s2.bind(("0.0.0.0", 81))
try:
    s2.listen(1)
except OSError as e:
    print("no ap, no network:", e)
print("done")
`;

const RAW = (online) => `import wifi, socketpool, time, errno, ipaddress
def csum(b):
    if len(b) % 2:
        b = b + b"\\x00"
    s = sum((b[i] << 8) | b[i + 1] for i in range(0, len(b), 2))
    while s >> 16:
        s = (s & 0xFFFF) + (s >> 16)
    return ~s & 0xFFFF
${online ? 'wifi.radio.connect("simnet", "simpassword")' : ''}
pool = socketpool.SocketPool(wifi.radio)
s = pool.socket(pool.AF_INET, pool.SOCK_RAW, pool.IPPROTO_ICMP)
s.settimeout(1)
req = bytearray(b"\\x08\\x00\\x00\\x00\\x12\\x34\\x00\\x01hello")
c = csum(bytes(req))
req[2], req[3] = c >> 8, c & 0xFF
try:
    t0 = time.monotonic()
    s.sendto(req, ("8.8.8.8", 0))
except OSError as e:
    print("offline send:", e.errno == errno.EHOSTUNREACH)
else:
    buf = bytearray(64)
    n, addr = s.recvfrom_into(buf)
    rtt = time.monotonic() - t0
    print("reply", n, addr, buf[0] >> 4, buf[9], buf[20], bytes(buf[24:28]) == bytes(req[4:8]), bytes(buf[28:n]))
    print("sums", csum(bytes(buf[:20])) == 0, csum(bytes(buf[20:n])) == 0, ".".join(str(b) for b in buf[12:16]))
    print("rtt", 0.015 <= rtt < 0.5)
    s.setblocking(False)
    try:
        s.recvfrom_into(buf)
    except OSError as e:
        print("nothing more", e.errno == errno.EAGAIN)
    s.settimeout(0.1)
    s.sendto(b"\\x0d\\x00\\xf2\\xff\\x00\\x00\\x00\\x00", ("8.8.8.8", 0))
    try:
        s.recvfrom_into(buf)
    except OSError as e:
        print("other icmp", e.errno == errno.ETIMEDOUT)
s.close()
ip = ipaddress.ip_address("8.8.8.8")
print("ping", wifi.radio.ping(ip), wifi.radio.ping(ip, timeout=0.01))
print("done")
`;

async function run(board, code, { network = null, visit = null } = {}) {
    const drive = await tempDir('ap-raw-');
    const sim = new Simulator({ board, drive, ...(network ? { network } : {}) });
    await sim.start();
    await sim.writeDriveFile('t.py', code);
    sim.runFile('/t.py');
    if (visit) await visit(sim);
    await sim.waitFor({ timeoutMs: 30000, until: () => /\ndone|Traceback/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
}

for (const [board, esp] of [['adafruit_magtag_2.9_grayscale', true], ['raspberry_pi_pico2_w', false]]) {
    let reply = null;
    const out = await run(board, AP, {
        visit: async (sim) => {
            await sim.waitFor({ timeoutMs: 20000, until: () => /listening|Traceback/.test(sim.readConsole({ all: true })) });
            const v = sim.network.visit(80, { from: '192.168.4.2' });
            v?.send('there');
            if (v) { await sim.waitFor({ timeoutMs: 10000, until: () => v.closed }); reply = new TextDecoder().decode(v.bytes()); }
        },
    });
    check(/before False None None/.test(out), `${board}: no access point to begin with (ap_active False, no address, stations_ap None)`, out);
    check(/refused ssid length must be 1-32/.test(out) && /refused password length must be 8-64/.test(out) && /refused AuthMode\.OPEN is not used with password/.test(out),
        `${board}: CircuitPython's refusals: an empty SSID, a short password, AuthMode.OPEN with a password`, out);
    check(new RegExp(`refused ${esp ? 'Invalid channel' : 'channel must be <= 13'}`).test(out), `${board}: channel 14 refused as ${esp ? 'ESP-IDF' : 'CYW43'} does`, out);
    check(/ap True 192\.168\.4\.1 192\.168\.4\.1 255\.255\.255\.0 \[\] False/.test(out), `${board}: started: 192.168.4.1, its gateway and subnet, no stations listed, not connected as a station`, out);
    check(reply === 'hi there', `${board}: a server on the access point takes a visitor's connection with the network off (${JSON.stringify(reply)})`, out);
    check(/stopped False None/.test(out) && /no ap, no network: \[Errno 113\]/.test(out), `${board}: stopped: its address gone, and a server refused again (no network)`, out);

    const on = await run(board, RAW(true), { network: { backend: 'standins' } });
    check(/reply 33 \('8\.8\.8\.8', 0\) 4 1 0 True b'hello'/.test(on), `${board}: a raw ICMP socket: the echo request answered with the whole IPv4 packet (33 bytes: version 4, protocol 1, an echo reply with the request's id, sequence and data) from 8.8.8.8`, on);
    check(/sums True True 8\.8\.8\.8/.test(on) && /rtt True/.test(on), `${board}: both checksums right, its source the address pinged, after about 20 ms`, on);
    check(/nothing more True/.test(on) && /other icmp True/.test(on), `${board}: nothing more waiting (EAGAIN); another ICMP message goes unanswered (ETIMEDOUT)`, on);
    check(/ping 0\.02 None/.test(on), `${board}: wifi.radio.ping(): 0.02 s; None with a 10 ms timeout`, on);
    const off = await run(board, RAW(false));
    check(/offline send: True/.test(off) && /ping None None/.test(off), `${board}: offline: sending raises EHOSTUNREACH, ping gives None`, off);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
