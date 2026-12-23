# The dishwasher guide's clean.bmp through OnDiskBitmap, as the guide does it.
import time, board, displayio
d = board.DISPLAY
here = "/sim_tests/boards/adafruit_magtag_2.9_grayscale"
bmp = displayio.OnDiskBitmap(here + "/images/clean.bmp")
g = displayio.Group()
g.append(displayio.TileGrid(bmp, pixel_shader=bmp.pixel_shader))
d.root_group = g
time.sleep(d.time_to_refresh)
d.refresh()
while d.busy:
    time.sleep(0.1)
