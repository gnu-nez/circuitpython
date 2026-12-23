// CircuitPython's own audio (WASM_AUDIO_C: audiocore, audiomixer, audiomp3 in C; the outputs' samples pulled by the
// port's audio "DMA", port/audio_stream.c, and streamed to the host, js/audio/sink.mjs), on the Pico 2 W's PWM
// output: what the host receives (its pitch: a 400 Hz sine, a whole number of cycles a loop), a one-shot sample ending on time, pause and resume, stop, a WaveFile
// from the drive, an MP3 decoded by CircuitPython's own decoder (lib/mp3), and a Mixer.
//   node sim_tests/audio/test_audio_c.mjs        (from ports/wasm, the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile, copyFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const here = path.dirname(new URL(import.meta.url).pathname);
const drive = await tempDir('audio-c-');
for (const f of ['tone440.mp3', 'tone660.wav']) await copyFile(path.join(here, f), path.join(drive, f));
await writeFile(path.join(drive, 'code.py'), `import audiocore, audiopwmio, audiomixer, audiomp3, array, math, time, board
out = audiopwmio.PWMAudioOut(board.GP0)
rate = 16000
sine = array.array("h", [int(10000 * math.sin(2 * math.pi * n / 40)) for n in range(400)])   # 400 Hz exactly: 40 samples a cycle
out.play(audiocore.RawSample(sine, sample_rate=rate), loop=True)
time.sleep(1.0)
print("looping:", out.playing)
out.pause(); print("paused:", out.paused, out.playing)
out.resume(); print("resumed:", out.paused)
out.stop(); print("stopped:", out.playing)
short = audiocore.RawSample(array.array("h", list(sine) * 4), sample_rate=rate)   # 1600 samples: 0.1 s
out.play(short)
t = time.monotonic()
while out.playing:
    time.sleep(0.01)
print("one-shot ended after %.2f s" % (time.monotonic() - t))
w = audiocore.WaveFile(open("/tone660.wav", "rb"))
print("wave:", w.sample_rate, w.bits_per_sample, w.channel_count)
out.play(w)
while out.playing:
    time.sleep(0.05)
m = audiomp3.MP3Decoder(open("/tone440.mp3", "rb"))
print("mp3:", m.sample_rate, m.channel_count)
out.play(m)
while out.playing:
    time.sleep(0.05)
mix = audiomixer.Mixer(voice_count=1, sample_rate=rate, channel_count=1, bits_per_sample=16, samples_signed=True)
mix.voice[0].play(audiocore.RawSample(sine, sample_rate=rate), loop=True)
out.play(mix)
time.sleep(0.5)
out.stop()
print("done")
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive });
await sim.start();
sim.runFile('/code.py');
let seenLoop = null;
await sim.waitFor({ timeoutMs: 30000, until: () => {
    if (!seenLoop) { const p = sim.audio.status().playing[0]; if (p && /looping: True/.test(sim.readConsole({ all: true }))) seenLoop = p; }
    return /\ndone|Error/.test(sim.readConsole({ all: true }));
} });
const out = sim.readConsole({ all: true });
const hist = sim.audio.history.filter((h) => h.stream);
sim.close();
const near = (a, b, tol) => Math.abs(a - b) <= tol;
check(seenLoop && near(seenLoop.frequency, 400, 6), `a looping 400 Hz RawSample: the host hears ~400 Hz (${seenLoop?.frequency})`, out);
check(/paused: True True/.test(out) && /resumed: False/.test(out) && /stopped: False/.test(out), 'pause (paused, still playing), resume, stop', out);
const oneShot = Number((out.match(/one-shot ended after ([\d.]+) s/) || [])[1]);
check(oneShot >= 0.09 && oneShot <= 0.2, `a 0.1 s one-shot sample ends on time (${oneShot} s)`, out);
check(/wave: 16000 16 1/.test(out) && hist.some((h) => near(h.frequency, 660, 8) && near(h.seconds, 0.5, 0.05)), 'a WaveFile from the drive: 16 kHz, 16 bits, mono; the host hears 660 Hz for 0.5 s', JSON.stringify(hist));
check(/mp3: 16000 1/.test(out) && hist.some((h) => near(h.frequency, 440, 8) && h.seconds > 0.9), 'an MP3 decoded by CircuitPython\'s own decoder: the host hears 440 Hz for ~1 s', JSON.stringify(hist));
check(/\ndone/.test(out) && hist.some((h) => near(h.frequency, 400, 8) && near(h.seconds, 0.5, 0.3)), 'a Mixer playing a looping voice: 400 Hz', JSON.stringify(hist));
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
