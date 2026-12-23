# audiopwmio on the MagTag (new in CircuitPython 11 on the ESP32-S2): a PWMAudioOut on a free pin plays a sample
# and stops.
import array, audiocore, audiopwmio, board, time
tone = audiocore.RawSample(array.array("h", [0, 16000, 0, -16000] * 50), sample_rate=8000)
out = audiopwmio.PWMAudioOut(board.D10)
out.play(tone, loop=True)
time.sleep(0.05)
print("playing", out.playing)
out.stop()
print("stopped", out.playing)
out.deinit()
