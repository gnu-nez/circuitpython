// usb_audio on a board that has it (the Circuit Playground Bluefruit by default; CircuitPython's binding and shared module over port/usb_audio_sim.c,
// the host computer played by the test, bus.usbAudioHost()): enable()'s rules with CircuitPython's messages (in boot.py
// at least one of microphone and speaker; in code.py, the host having enumerated the board, "Cannot change USB devices
// now"); the host reads the board's sample rate (UAC2 GET CUR, CircuitPython's own handler); a mismatched sample refused;
// a synthio note through the microphone reaching the host at its pitch; the host's tone through the speaker read by the
// board (USBSpeaker.read(destination, length)) at its pitch.
//   node sim_tests/usb_audio/test_usb_audio.mjs [board]        (from ports/wasm, the board built; the Bluefruit by default)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const freq = (s, rate) => {        // zero crossings upward, over the samples after the first tenth
    let n = 0, first = -1, last = -1;
    for (let i = Math.floor(s.length / 10); i + 1 < s.length; i++) {
        if (s[i] < 0 && s[i + 1] >= 0) { n++; if (first < 0) first = i; last = i; }
    }
    return n > 1 ? (n - 1) * rate / (last - first) : 0;
};
const drive = tempDir('usb-audio-');
writeFileSync(path.join(drive, 'boot.py'), `import usb_audio
try:
    usb_audio.enable(microphone=False, speaker=False)
except ValueError as e:
    print("none:", e)
usb_audio.enable(sample_rate=16000, channel_count=1, microphone=True, speaker=True)
print("boot enabled")
`);
writeFileSync(path.join(drive, 'code.py'), `import array, time, synthio, usb_audio
try:
    usb_audio.enable(sample_rate=16000, channel_count=1, microphone=True)
except RuntimeError as e:
    print("again:", e)
mic, spk = usb_audio.usb_microphone, usb_audio.usb_speaker
print("objects", type(mic).__name__, type(spk).__name__)
try:
    mic.play(synthio.Synthesizer(sample_rate=22050, channel_count=1))
except ValueError as e:
    print("mismatch:", e)
synth = synthio.Synthesizer(sample_rate=16000, channel_count=1)
mic.play(synth)
synth.press(69)
print("mic playing", mic.playing)
time.sleep(1.5)
print("spk wait")
buf = array.array("h", [0] * 512)
got = []
t0 = time.monotonic()
while len(got) < 8000 and time.monotonic() - t0 < 4:
    n = spk.read(buf, len(buf))
    got.extend(buf[:n])
    time.sleep(0.01)
up = [i for i in range(len(got) // 10, len(got) - 1) if got[i] < 0 <= got[i + 1]]
f = (len(up) - 1) * 16000 / (up[-1] - up[0]) if len(up) > 1 else 0
print("spk", len(got), round(f), spk.connected)
print("done")
`);
const BOARD = process.argv[2] || 'circuitplayground_bluefruit';    // (any usb_audio board: the RP2 ones too)
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
const host = sim.bus.usbAudioHost();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 15000, until: () => /mic playing|Error:/.test(sim.readConsole({ all: true })) });
host.listen();
const rate = host.sampleRate();
console.log('host state after listen():', JSON.stringify(host.state()));
await sim.waitFor({ timeoutMs: 15000, until: () => /spk wait|Error:/.test(sim.readConsole({ all: true })) });
console.log('host state before stop():', JSON.stringify(host.state()));
host.stop();
const mic = host.samples();
const tone = new Int16Array(16000 * 2);
for (let i = 0; i < tone.length; i++) tone[i] = Math.round(12000 * Math.sin(2 * Math.PI * 1000 * i / 16000));
host.play(tone);
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback/.test(out), 'boot.py and the program run without an error', out);
check(/none: At least one of microphone and speaker must be enabled/.test(out) && /boot enabled/.test(out), 'boot.py: enable(microphone=False, speaker=False) refused with CircuitPython\'s message; enable(16000, mono, microphone, speaker) accepted', out);
check(/again: Cannot change USB devices now/.test(out), 'code.py: enable() again: "Cannot change USB devices now" (the host has enumerated the board)', out);
check(/objects USBMicrophone USBSpeaker/.test(out), 'usb_audio.usb_microphone and usb_speaker: the singletons boot.py asked for', out);
check(/mismatch: The sample's sample_rate does not match/.test(out), 'a 22050 Hz synthesizer refused by the 16000 Hz microphone: "The sample\'s sample_rate does not match"', out);
check(rate === 16000, `the host reads the board's sample rate through CircuitPython's own request handler: ${rate}`, out);
const f = freq(mic, 16000);
check(mic.length > 8000 && Math.abs(f - 440) < 440 * 0.02, `synthio's note 69 through the microphone reaches the host: ${mic.length} samples, ${f.toFixed(1)} Hz (440)`, out);
const sp = out.match(/spk (\d+) (\d+) (\w+)/);
check(!!sp && +sp[1] >= 8000 && Math.abs(+sp[2] - 1000) < 20 && sp[3] === 'True', `the host's 1000 Hz tone through the speaker, read by the board: ${sp ? sp[1] + ' samples, ' + sp[2] + ' Hz, connected ' + sp[3] : '?'}`, out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
