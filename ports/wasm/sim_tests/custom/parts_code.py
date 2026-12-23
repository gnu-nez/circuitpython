# A program for the custom board in pico-parts.json (a Pico 2 W with parts on its pins).
import board, digitalio, analogio, busio, time, neopixel_write
btn = digitalio.DigitalInOut(board.GP10)
btn.pull = digitalio.Pull.UP
led = digitalio.DigitalInOut(board.GP11)
led.direction = digitalio.Direction.OUTPUT
led.value = True
pot = analogio.AnalogIn(board.GP26)
i2c = busio.I2C(board.GP5, board.GP4)
while not i2c.try_lock():
    pass
print("i2c", [hex(a) for a in i2c.scan()])
i2c.unlock()
strip = digitalio.DigitalInOut(board.GP16)
strip.direction = digitalio.Direction.OUTPUT
neopixel_write.neopixel_write(strip, bytearray([0, 255, 0] * 8))
print("button", btn.value, "pot", round(pot.value / 65535, 2))
time.sleep(0.4)
print("button", btn.value)
print("done")
