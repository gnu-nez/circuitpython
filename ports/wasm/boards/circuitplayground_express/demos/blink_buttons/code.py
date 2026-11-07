# Circuit Playground Express: buttons light the NeoPixels, the switch picks
# the color, tilt the board to move the light around the ring.
import time
from adafruit_circuitplayground import cp

cp.pixels.brightness = 0.2
while True:
    color = (0, 0, 255) if cp.switch else (255, 0, 0)
    x, y, _ = cp.acceleration
    lit = int(((x + 10) / 20) * 9) % 10
    cp.pixels.fill((0, 0, 0))
    if cp.button_a or cp.button_b:
        cp.pixels.fill(color)
    else:
        cp.pixels[lit] = color
    cp.red_led = cp.touch_A1
    time.sleep(0.05)
