# Blink the Pico 2 W's LED.  On a Pico 2 W the LED is on the Wi-Fi chip (the CYW43439), not on
# a GPIO: board.LED is its GPIO0, and digitalio drives it like any other pin.
import time
import board
import digitalio

led = digitalio.DigitalInOut(board.LED)
led.direction = digitalio.Direction.OUTPUT

while True:
    led.value = not led.value
    print("LED", "on" if led.value else "off")
    time.sleep(0.5)
