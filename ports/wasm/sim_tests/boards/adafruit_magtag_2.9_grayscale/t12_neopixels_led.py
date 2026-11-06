# NeoPixels behind NEOPIXEL_POWER (active low), and the red LED.
import time, board, digitalio, neopixel
power = digitalio.DigitalInOut(board.NEOPIXEL_POWER)
power.switch_to_output(True)            # not powered
pixels = neopixel.NeoPixel(board.NEOPIXEL, 4, brightness=1.0)
pixels.fill(0xFF0000)                   # lost: the pixels have no power
power.value = False                     # power on
pixels[0] = 0xFF0000
pixels[1] = 0x00FF00
pixels[2] = 0x0000FF
pixels[3] = 0x101010
led = digitalio.DigitalInOut(board.LED)
led.switch_to_output(False)
for _ in range(3):
    led.value = True
    time.sleep(0.05)
    led.value = False
    time.sleep(0.05)
led.value = True
