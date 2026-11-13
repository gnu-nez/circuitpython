# A program for tft-wing.json: the 3.5" TFT FeatherWing filled red (no library: CircuitPython's own
# fourwire and busdisplay, the panel's sleep-out and display-on).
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
time.sleep(2)
print("done")
