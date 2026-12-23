# When a program ends without a deep sleep, the e-paper display shows the terminal once its
# refresh time allows, as on a board: CircuitPython's main.c refreshes it then
# (maybe_refresh_epaperdisplay), so an error can be read on the glass.  After a deep sleep the
# picture stays (t08, t09).  The devices' file looks at the glass when this program prints
# "black", and again some seconds after it has ended.
import time, board, displayio
d = board.DISPLAY
g = displayio.Group()
pal = displayio.Palette(1)
pal[0] = 0x000000
g.append(displayio.TileGrid(displayio.Bitmap(296, 128, 1), pixel_shader=pal))
d.root_group = g
time.sleep(d.time_to_refresh)
d.refresh()
while d.busy:
    time.sleep(0.1)
print("black")
