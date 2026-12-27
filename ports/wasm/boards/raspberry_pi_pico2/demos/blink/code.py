# Blink the Pico 2's LED.  On a Pico 2 the LED is on GP25 (board.LED).
import time
import board
import digitalio

led = digitalio.DigitalInOut(board.LED)
led.direction = digitalio.Direction.OUTPUT

while True:
    led.value = not led.value
    print("LED", "on" if led.value else "off")
    time.sleep(0.5)
