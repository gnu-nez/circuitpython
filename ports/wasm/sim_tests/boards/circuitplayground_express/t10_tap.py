# Taps: adafruit_circuitplayground's tap detection on the LIS3DH's click
# detector (the test's devices module taps the board once, then twice).
import time
from adafruit_circuitplayground import cp
cp.detect_taps = 1
t = time.monotonic()
while not cp.tapped and time.monotonic() - t < 3:
    time.sleep(0.02)
print("single tap", cp.tapped or time.monotonic() - t < 3)
cp.detect_taps = 2
t = time.monotonic()
seen = False
while time.monotonic() - t < 3:
    if cp.tapped:
        seen = True
        break
    time.sleep(0.02)
print("double tap", seen)
