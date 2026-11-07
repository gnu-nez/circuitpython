# NeoPixels, the red LED and a tone (silent, with the real timing).
import time
from adafruit_circuitplayground import cp
cp.pixels.brightness = 1.0
cp.pixels.fill((0, 0, 0))
cp.pixels[0] = (255, 0, 0)
cp.pixels[9] = (0, 0, 255)
cp.red_led = True
t = time.monotonic()
cp.play_tone(440, 0.5)
print("tone", round(time.monotonic() - t, 1))
