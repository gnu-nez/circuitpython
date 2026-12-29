// mdns (modules/network_sim/mdns.py: CircuitPython's mdns on the simulated LAN, following each board's port) on two
// boards in one session, the network on (the stand-ins): a Pico 2 W (the RP2's rules) advertises an HTTP service, a
// MagTag (the ESP's) finds it, with its hostname, port and address.  Each port's rules and messages: the built-in
// WiFi only; one Server at a time on the ESP, any number on the RP2 (its port never sets the flag it checks); the
// RP2's hostname cpy- and the MAC's last bytes, the ESP's the interface's (cpy-2.9_grayscale- and the MAC), the ESP
// rejecting txt_records, the binding's own txt_records check.  Then each board with the web workflow on
// (CIRCUITPY_WEB_API_PASSWORD): mdns.Server(wifi.radio) is the workflow's own server, the same object each time, its
// instance name the board's name (shared-bindings/mdns/Server.c, supervisor_web_workflow_mdns()).
//   node sim_tests/mdns/test_mdns.mjs        (from ports/wasm, the Pico 2 W and MagTag built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const run = async (board, code, mark, extra = '') => {
    const drive = await tempDir('mdns-');
    await writeFile(path.join(drive, 'code.py'), code);
    // (The simulated access point's credentials, as the network tests give them: sim_tests/net/test_server.mjs.)
    await writeFile(path.join(drive, 'settings.toml'), 'CIRCUITPY_WIFI_SSID = "simnet"\nCIRCUITPY_WIFI_PASSWORD = "simpassword"\n' + extra);
    const sim = new Simulator({ board, drive, network: { backend: 'standins' } });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => new RegExp(`(^|\\n)${mark}[\\r\\n]|Error:`).test(sim.readConsole({ all: true })) });
    return sim;
};
const pico = await run('raspberry_pi_pico2_w', `import wifi, mdns, time
import os
wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))
s = mdns.Server(wifi.radio)
print("pico hostname", s.hostname, "instance", s.instance_name)
try:
    s2 = mdns.Server(wifi.radio)
    print("second: allowed, same object", s2 is s)
except RuntimeError as e:
    print("second:", e)
try:
    s.advertise_service(service_type="_x", protocol="_tcp", port=1, txt_records=[1])
except ValueError as e:
    print("txt type:", e)
s.instance_name = "Pico web"
s.advertise_service(service_type="_http", protocol="_tcp", port=80, txt_records=["path=/"])
print("advertised", wifi.radio.ipv4_address)
while True:
    time.sleep(1)
`, 'advertised');
const magtag = await run('adafruit_magtag_2.9_grayscale', `import wifi, mdns
import os
wifi.radio.connect(os.getenv("CIRCUITPY_WIFI_SSID"), os.getenv("CIRCUITPY_WIFI_PASSWORD"))
try:
    mdns.Server(object())
except ValueError as e:
    print("not wifi:", e)
s = mdns.Server(wifi.radio)
print("magtag hostname", s.hostname, wifi.radio.hostname)
try:
    mdns.Server(wifi.radio)
except RuntimeError as e:
    print("esp second:", e)
try:
    s.advertise_service(service_type="_http", protocol="_tcp", port=80, txt_records=["a=b"])
except NotImplementedError as e:
    print("esp txt:", e)
found = s.find(service_type="_http", protocol="_tcp", timeout=1)
for r in found:
    print("found", r.hostname, r.instance_name, r.port, r.ipv4_address)
print("count", len(found))
s.deinit()
try:
    s.hostname
except ValueError as e:
    print("deinited:", e)
print("done")
`, 'done');
const po = pico.readConsole({ all: true }), mo = magtag.readConsole({ all: true });
pico.close(); magtag.close();
const out = po + '\n----\n' + mo;
check(!/Traceback/.test(out), 'both programs run without an error', out);
check(/pico hostname cpy-005e01 instance cpy-005e01/.test(po), 'the RP2: hostname cpy- and the MAC\'s last three bytes (none set), the instance name the hostname until set', out);
check(/second: allowed, same object False/.test(po), 'the RP2: a second Server is allowed (its port never refuses one)', out);
check(/esp second: mDNS already initialized/.test(mo), 'the ESP: a second Server, "mDNS already initialized"', out);
check(/txt type: Failed to add service TXT record; non-string or bytes found in txt_records/.test(po), 'the binding\'s own txt_records check', out);
check(/not wifi: mDNS only works with built-in WiFi/.test(mo), 'not the radio: "mDNS only works with built-in WiFi"', out);
check(/magtag hostname cpy-2\.9_grayscale-7cdfa1005e01 cpy-2\.9_grayscale-7cdfa1005e01/.test(mo), 'the ESP: the interface\'s hostname, CircuitPython\'s cpy-<board id end>-<MAC>', out);
check(/esp txt: txt_records/.test(mo), 'the ESP rejects txt_records (NotImplementedError)', out);
check(/found cpy-005e01 Pico web 80 \d+\.\d+\.\d+\.\d+/.test(mo) && /count 1/.test(mo), 'the MagTag finds the Pico 2 W\'s service: its hostname, instance, port and address', out);
check(/deinited: Object has been deinitialized and can no longer be used\. Create a new object\./.test(mo), 'after deinit: CircuitPython\'s deinitialized message', out);
// With the web workflow on: a program is given the workflow's own server, on either port.
const workflow = `import wifi, mdns
a = mdns.Server(wifi.radio)
b = mdns.Server(wifi.radio)
print("workflow server: same object", a is b, "instance", a.instance_name)
a.instance_name = "renamed"
print("renamed:", b.instance_name)
a.deinit()
try:
    b.hostname
except ValueError as e:
    print("deinited:", e)
print("wfdone")
`;
for (const [board, name] of [['raspberry_pi_pico2_w', 'Raspberry Pi Pico 2 W'], ['adafruit_magtag_2.9_grayscale', 'Adafruit MagTag']]) {
    const sim = await run(board, workflow, 'wfdone', 'CIRCUITPY_WEB_API_PASSWORD = "simpassword"\n');
    const wo = sim.readConsole({ all: true });
    sim.close();
    check(!/Traceback/.test(wo) && new RegExp(`workflow server: same object True instance ${name}\\r?\\n`).test(wo)
        && /renamed: renamed/.test(wo) && /deinited: Object has been deinitialized/.test(wo),
        `${board}, the web workflow on: mdns.Server(wifi.radio) is the workflow's server (the same object, instance name "${name}"); deinit() ends it`, wo);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
