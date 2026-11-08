# audiomixer: a Mixer on the speaker, two voices (one at half level), one stopped, then the output.
import array, math, time, board, audiocore, audiomixer, audioio
def tone(f, n=100):
    return audiocore.RawSample(array.array("h", [int(math.sin(2 * math.pi * i / n) * 20000) for i in range(n)]), sample_rate=f * 100)
out = audioio.AudioOut(board.SPEAKER)
mixer = audiomixer.Mixer(voice_count=2, sample_rate=22050, channel_count=1, bits_per_sample=16, samples_signed=True)
out.play(mixer)
mixer.voice[0].play(tone(440), loop=True)
mixer.voice[1].level = 0.5
mixer.voice[1].play(tone(660), loop=True)
time.sleep(0.3)
print("mixing", mixer.playing, mixer.voice[0].playing, mixer.voice[1].playing)
mixer.voice[0].stop()
print("one voice", mixer.voice[0].playing, mixer.voice[1].playing)
out.stop()
print("stopped", mixer.playing)
