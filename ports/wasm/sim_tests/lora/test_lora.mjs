// LoRa between simulated Feather RP2040 RFM95s (js/devices/sx1276.mjs), with
// Adafruit's adafruit_rfm9x: a sender, a receiver on the same settings (gets
// each packet, with its RSSI), and one on another spreading factor (hears
// nothing); and the time on air the sender sees (SF7, 125 kHz).
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/lora/test_lora.mjs
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';
import { sharedLoRaAir } from '../../js/devices/sx1276.mjs';

const B = process.env.CPWASM_BUNDLE_LIB;
if (!B) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

async function board(code) {
    const drive = await tempDir('lora-');
    await mkdir(path.join(drive, 'lib'));
    await cp(path.join(B, 'adafruit_rfm9x.py'), path.join(drive, 'lib', 'adafruit_rfm9x.py'));
    await writeFile(path.join(drive, 'code.py'), code.join('\n'));
    const sim = new Simulator({ board: 'adafruit_feather_rp2040_rfm', drive });
    await sim.start();
    return sim;
}
const setup = (extra = []) => ['import time, board, digitalio, adafruit_rfm9x',
    'rfm = adafruit_rfm9x.RFM9x(board.SPI(), digitalio.DigitalInOut(board.RFM_CS), digitalio.DigitalInOut(board.RFM_RST), 915.0)', ...extra];
const receiver = await board([...setup(), 'print("listening")', 'got = 0',
    'while got < 3:', '    p = rfm.receive(timeout=3.0)', '    if p is None:', '        print("nothing"); break',
    '    got += 1', '    print("received", p, "rssi", rfm.last_rssi)']);
const deaf = await board([...setup(['rfm.spreading_factor = 9']), 'print("listening")',
    'p = rfm.receive(timeout=2.5)', 'print("other SF got", p)']);
const sender = await board([...setup(), 'for i in range(3):', '    t = time.monotonic()', '    rfm.send(bytes("hello lora %d" % i, "utf-8"))',
    '    print("sent", i, "in %d ms" % ((time.monotonic() - t) * 1000))', '    time.sleep(0.3)']);
receiver.runFile('/code.py'); deaf.runFile('/code.py');
await receiver.waitFor({ timeoutMs: 15000, until: () => /listening/.test(receiver.readConsole({ all: true })) });
await deaf.waitFor({ timeoutMs: 15000, until: () => /listening/.test(deaf.readConsole({ all: true })) });
sender.runFile('/code.py');
for (const s of [sender, receiver, deaf]) await s.waitFor({ timeoutMs: 20000, until: () => s.state().phase !== 'code' });
const r = receiver.readConsole({ all: true }), d = deaf.readConsole({ all: true }), s = sender.readConsole({ all: true });
const got = [...r.matchAll(/received bytearray\(b'hello lora (\d)'\) rssi (-?\d+)/g)];
check(got.length === 3 && got.map((m) => m[1]).join('') === '012', `the receiver gets the three packets in order: ${got.map((m) => m[0].slice(9)).join('; ') || r.slice(-300)}`);
check(got.every((m) => Number(m[2]) === sharedLoRaAir.rssi), `with the air's RSSI (${sharedLoRaAir.rssi} dBm) as rfm9x's last_rssi`);
check(/other SF got None/.test(d), 'a radio on another spreading factor (SF9) hears nothing');
const times = [...s.matchAll(/in (\d+) ms/g)].map((m) => Number(m[1]));
check(times.length === 3 && times.every((t) => t >= 40 && t < 400), `send() waits for the time on air (SF7, 125 kHz, 16-byte payload ≈ 51 ms): ${times.join(', ')} ms`);
for (const x of [sender, receiver, deaf]) x.close();

// The RFM69 version: FSK packets between two RFM69s with adafruit_rfm69, an
// encrypted pair, and an RFM95 on the same frequency hearing none of it.
async function board69(code) {
    const drive = await tempDir('rfm69-');
    await mkdir(path.join(drive, 'lib'));
    for (const l of ['adafruit_rfm69.py', 'adafruit_rfm9x.py']) await cp(path.join(B, l), path.join(drive, 'lib', l));
    await writeFile(path.join(drive, 'code.py'), code.join('\n'));
    const sim = new Simulator({ board: code.some((l) => /rfm9x/.test(l)) ? 'adafruit_feather_rp2040_rfm' : 'adafruit_feather_rp2040_rfm69', drive });
    await sim.start();
    return sim;
}
const s69 = (key) => ['import time, board, digitalio, adafruit_rfm69',
    'rfm = adafruit_rfm69.RFM69(board.SPI(), digitalio.DigitalInOut(board.RFM_CS), digitalio.DigitalInOut(board.RFM_RST), 915.0)',
    ...(key ? [`rfm.encryption_key = ${key}`] : [])];
const rx69 = await board69([...s69(), 'print("listening")', 'p = rfm.receive(timeout=3.0)', 'print("rfm69 got", p, "rssi", rfm.last_rssi)']);
const rxKey = await board69([...s69('b"\\x01\\x02\\x03\\x04\\x05\\x06\\x07\\x08\\x01\\x02\\x03\\x04\\x05\\x06\\x07\\x08"'), 'print("listening")', 'p = rfm.receive(timeout=3.0)', 'print("keyed got", p)']);
const lora = await board69(['import board, digitalio, adafruit_rfm9x',
    'rfm = adafruit_rfm9x.RFM9x(board.SPI(), digitalio.DigitalInOut(board.RFM_CS), digitalio.DigitalInOut(board.RFM_RST), 915.0)',
    'print("listening")', 'print("rfm95 got", rfm.receive(timeout=3.0))']);
for (const x of [rx69, rxKey, lora]) { x.runFile('/code.py'); await x.waitFor({ timeoutMs: 15000, until: () => /listening/.test(x.readConsole({ all: true })) }); }
const tx69 = await board69([...s69(), 'rfm.send(b"hello rfm69")', 'print("sent")']);
tx69.runFile('/code.py');
for (const x of [tx69, rx69, rxKey, lora]) await x.waitFor({ timeoutMs: 20000, until: () => x.state().phase !== 'code' });
check(/rfm69 got bytearray\(b'hello rfm69'\) rssi -60/.test(rx69.readConsole({ all: true })), `RFM69 to RFM69 with adafruit_rfm69: ${(rx69.readConsole({ all: true }).match(/rfm69 got .*/) || ['?'])[0]}`);
check(/keyed got None/.test(rxKey.readConsole({ all: true })), 'an RFM69 with an AES key hears nothing from one without');
check(/rfm95 got None/.test(lora.readConsole({ all: true })), 'an RFM95 (LoRa) hears nothing of an RFM69 (FSK) on the same frequency');
for (const x of [tx69, rx69, rxKey, lora]) x.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
