# A program for tft-wing.json: the 3.5" TFT FeatherWing filled red (no library: CircuitPython's own
# fourwire and busdisplay, the panel's sleep-out and display-on), then its TSC2007 (0x48) read over
# I2C, as adafruit_tsc2007 reads it (a command byte, the function in its top four bits; two bytes
# back, a 12-bit value), until a touch and its release: what the program saw is printed.  (It
# prints nothing between "drawn" and the touch: a line printed then grows the console and can move
# the screen the test is about to press.)
import board, busio, displayio, fourwire, busdisplay, time
displayio.release_displays()
spi = busio.SPI(board.SCK, board.MOSI)
bus = fourwire.FourWire(spi, command=board.D10, chip_select=board.D9)
display = busdisplay.BusDisplay(bus, bytes([0x11, 0x80, 0x78, 0x29, 0x80, 0x78]), width=480, height=320)
g = displayio.Group()
b = displayio.Bitmap(480, 320, 1)
p = displayio.Palette(1)
p[0] = 0xFF0000
g.append(displayio.TileGrid(b, pixel_shader=p))
display.root_group = g
display.refresh()
print("drawn")

i2c = board.I2C()
reply = bytearray(2)


def measure(function):  # 12 X, 13 Y, 14 Z1 (pressure: 0 untouched)
    while not i2c.try_lock():
        pass
    try:
        i2c.writeto(0x48, bytes([function << 4]))
        i2c.readfrom_into(0x48, reply)
    finally:
        i2c.unlock()
    return (reply[0] << 4) | (reply[1] >> 4)


touched = False
deadline = time.monotonic() + 30
while time.monotonic() < deadline:
    pressed = measure(14) > 0
    if pressed and not touched:
        touched = True
        print("touched at %.2f %.2f" % (measure(12) / 4095, measure(13) / 4095))
    elif touched and not pressed:
        print("released")
        break
    time.sleep(0.02)
else:
    print("no touch and release in 30 s")
print("done")
