# A strip longer than the old 256-byte pixel region of port memory: every byte
# sent reaches the strip on the pin (the device in t36_neopixel_long_strip.devices.mjs).
# Review finding R5: the bytes were cut at 256, so pixels from the 86th (RGB) or
# the 65th (RGBW) on never changed.
import board, digitalio, neopixel_write

pin = digitalio.DigitalInOut(board.NEOPIXEL)
pin.switch_to_output()
rgb = bytearray(300)                    # 100 pixels, 3 bytes each (G, R, B)
for i in range(100):
    rgb[i * 3] = i
    rgb[i * 3 + 1] = 200 - i
    rgb[i * 3 + 2] = 7
neopixel_write.neopixel_write(pin, rgb)
print("sent", len(rgb))
rgbw = bytes(range(256)) * 4            # 256 pixels, 4 bytes each
neopixel_write.neopixel_write(pin, rgbw)
print("sent", len(rgbw))
