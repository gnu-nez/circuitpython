# The Fruit Jam's five NeoPixels, its three buttons and its red LED.  The NeoPixels run a rainbow; BUTTON1 changes
# its speed, BUTTON2 its brightness, BUTTON3 turns it off and on.  The red LED is lit while its pin is low.
import time
import board
import digitalio
import keypad
import neopixel_write
import rainbowio

pixels_pin = digitalio.DigitalInOut(board.NEOPIXEL)
pixels_pin.direction = digitalio.Direction.OUTPUT
led = digitalio.DigitalInOut(board.LED)
led.switch_to_output(value=True)            # high: off
keys = keypad.Keys((board.BUTTON1, board.BUTTON2, board.BUTTON3), value_when_pressed=False, pull=True)

speeds = (1, 4, 12)
speed, brightness, running, hue, last_blink = 1, 0.3, True, 0, time.monotonic()
print("Fruit Jam: BUTTON1 speed, BUTTON2 brightness, BUTTON3 on/off")
while True:
    event = keys.events.get()
    if event and event.pressed:
        if event.key_number == 0:
            speed = speeds[(speeds.index(speed) + 1) % len(speeds)]
            print("speed", speed)
        elif event.key_number == 1:
            brightness = 0.05 if brightness >= 1.0 else min(1.0, brightness * 2)
            print("brightness", round(brightness, 2))
        else:
            running = not running
            print("on" if running else "off")
    buf = bytearray()
    for i in range(5):
        color = rainbowio.colorwheel((hue + i * 51) & 255) if running else 0
        r, g, b = (int(((color >> s) & 255) * brightness) for s in (16, 8, 0))
        buf += bytes((g, r, b))
    neopixel_write.neopixel_write(pixels_pin, buf)
    hue = (hue + speed) & 255
    if time.monotonic() - last_blink > 0.5:
        led.value = not led.value
        last_blink = time.monotonic()
    time.sleep(0.02)
