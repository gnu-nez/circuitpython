// analogbufio (common-hal: an analog pin's levels in time from the host, js/bus.mjs analogAt) with the analog
// signal part (js/devices/signal.mjs), on the Pico 2 W: a 100 Hz sine read at 10 kHz (the ADC's full range, its
// peaks 100 samples apart, as long as a board takes), 8-bit samples, loop=True filling in the background; and
// keypad_demux there (CircuitPython's own C over digitalio).
//   node sim_tests/analogbufio/test_analogbufio.mjs        (from ports/wasm, the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('analogbufio-');
await writeFile(path.join(drive, 'code.py'), `import analogbufio, array, board, time, keypad_demux
adc = analogbufio.BufferedIn(board.GP26, sample_rate=10000)
buf = array.array("H", [0] * 1000)
t = time.monotonic()
n = adc.readinto(buf)
print("read %d in %.2f s" % (n, time.monotonic() - t))
print("range", min(buf), max(buf))
peaks = [i for i in range(1, 999) if buf[i] >= buf[i - 1] and buf[i] > buf[i + 1] and buf[i] > 60000]
print("spacing", [b - a for a, b in zip(peaks, peaks[1:])][:4])
b8 = bytearray(200)
adc.readinto(b8)
print("8-bit", min(b8), max(b8))
ring = array.array("H", [7] * 500)
t = time.monotonic()
adc.readinto(ring, loop=True)
back = time.monotonic() - t
first = list(ring[:5])
time.sleep(0.03)
print("loop back in %.2f s; filled while sleeping %s; first changed %s" % (back, sum(1 for v in ring if v != 7) > 250, list(ring[:5]) != first or first[0] != 7))
print("keypad_demux", hasattr(keypad_demux, "DemuxKeyMatrix"))
print("done")
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'adc', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'sig', type: 'analog_signal', pins: { pin: 'GP26' }, options: { shape: 'sine', frequency: 100 } }] } });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, until: () => /\ndone|Error/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(/read 1000 in 0\.(08|09|1[0-5]) s/.test(out), 'readinto: 1000 samples at 10 kHz take 0.1 s, as on a board', out);
// (The sine's phase when sampling starts varies, so a sample seldom lands exactly on its trough or crest: a few
// steps of the 12-bit ADC either way, scaled, is the full range.)
const [lo, hi] = (out.match(/range (\d+) (\d+)/) || [0, -1, -1]).slice(1).map(Number);
check(lo >= 0 && lo <= 128 && hi >= 65400 && hi <= 65535, `a 12-bit ADC scaled to the full 16-bit range: the sine from ${lo} to ${hi}`, out);
check(/spacing \[(98|99|100|101|102), (98|99|100|101|102), (98|99|100|101|102)/.test(out), 'a 100 Hz sine read at 10 kHz: its peaks 100 samples apart', out);
check(/8-bit 0 255/.test(out), '8-bit samples: 0 to 255', out);
check(/loop back in 0\.0\d s; filled while sleeping True/.test(out), 'loop=True returns at once, and the buffer fills in the background', out);
check(/keypad_demux True/.test(out), 'keypad_demux there (DemuxKeyMatrix)', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
