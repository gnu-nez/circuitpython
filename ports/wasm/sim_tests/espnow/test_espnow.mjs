// espnow on two MagTags with their own radio MACs (mcp/simulator.mjs's mac option, as each real board has its own):
// CircuitPython's binding and the ESP port's own chip layer (compiled as they are) over the simulator's ESP-NOW
// (port/espnow_sim.c) and the realm's air (js/devices/espnow_air.mjs).  ESPNow() switches the radio on (the chip layer,
// through the radio state the wifi stand-in shares); a send to a peer not added fails with ESP-IDF's
// ESP_ERR_ESPNOW_NOT_FOUND, which the ESP port reports as "ESP-NOW error 0x3069"; a broadcast and a unicast arrive with
// the sender's MAC; a unicast to a board not there counts as a send failure.
//   node sim_tests/espnow/test_espnow.mjs        (from ports/wasm, the MagTag built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const start = async (code, mac, mark) => {
    const drive = tempDir('espnow-');
    writeFileSync(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive, mac });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, until: () => new RegExp(`(^|\\n)${mark}[\\r\\n]|Error:`).test(sim.readConsole({ all: true })) });
    return sim;
};
const finish = async (sim) => {
    await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
    const out = sim.readConsole({ all: true });
    sim.close();
    return out;
};
const a = await start(`import espnow, wifi, time
wifi.radio.enabled = False
e = espnow.ESPNow()
print("radio", wifi.radio.enabled, wifi.radio.mac_address.hex())
print("ready")
time.sleep(2)
pkts = []
while True:
    p = e.read()
    if p is None:
        break
    pkts.append((p.mac.hex(), bytes(p.msg), p.rssi))
print("got", pkts)
print("done")
`, '7c:df:a1:00:5e:02', 'ready');
const b = await finish(await start(`import espnow, espidf
e = espnow.ESPNow()
a = espnow.Peer(mac=b"\\x7c\\xdf\\xa1\\x00\\x5e\\x02")
try:
    e.send(b"no peer", a)
except espidf.IDFError as ex:
    print("unadded:", ex)
everyone = espnow.Peer(mac=b"\\xff\\xff\\xff\\xff\\xff\\xff")
e.peers.append(everyone)
e.send(b"hello all", everyone)
e.peers.append(a)
e.send(b"just you", a)
ghost = espnow.Peer(mac=b"\\x7c\\xdf\\xa1\\x00\\x5e\\x09")
e.peers.append(ghost)
e.send(b"nobody", ghost)
print("counts", e.send_success, e.send_failure)
print("done")
`, '7c:df:a1:00:5e:03', 'done'));
const recv = await finish(a);
const out = recv + '\n----\n' + b;
check(!/Traceback/.test(out), 'both programs run without an error', out);
check(/radio True 7cdfa1005e02/.test(recv), 'ESPNow() switches the radio on (it was off), the board\'s own MAC (the run\'s)', out);
check(/unadded: ESP-NOW error 0x3069/.test(b), 'a send to a peer not added: ESP_ERR_ESPNOW_NOT_FOUND, the ESP port\'s report ("ESP-NOW error 0x3069")', out);
check(/counts 2 1/.test(b), 'the send counts: the broadcast and the unicast succeed, the unicast to a board not there fails', out);
check(/got \[\('7cdfa1005e03', b'hello all', -40\), \('7cdfa1005e03', b'just you', -40\)\]/.test(recv), 'the receiver: the broadcast and the unicast, with the sender\'s MAC and an RSSI', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
