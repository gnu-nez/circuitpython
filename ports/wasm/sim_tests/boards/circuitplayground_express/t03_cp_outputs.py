# NeoPixels, the red LED and a tone (silent, with the real timing).
import time
# (A wall-clock time: up to 0.15 s long is the machine's load, and prints as meant; short of it by more than
# rounding (ended early) prints what it was, and fails.)
def at(t, want):
    return want if -0.05 <= t - want <= 0.15 else round(t, 2)
from adafruit_circuitplayground import cp
cp.pixels.brightness = 1.0
cp.pixels.fill((0, 0, 0))
cp.pixels[0] = (255, 0, 0)
cp.pixels[9] = (0, 0, 255)
cp.red_led = True
t = time.monotonic()
cp.play_tone(440, 0.5)
print("tone", at(time.monotonic() - t, 0.5))
