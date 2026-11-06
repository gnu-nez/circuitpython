# Markers at known logical positions: where does the viewer see them?
import time, board, displayio
d = board.DISPLAY
pal = displayio.Palette(3)
pal[0] = 0xFFFFFF
pal[1] = 0x000000
pal[2] = 0x555555
bmp = displayio.Bitmap(d.width, d.height, 3)
for x in range(10):
    for y in range(10):
        bmp[x, y] = 1                              # black, top-left
for x in range(280, 296):
    for y in range(120, 128):
        bmp[x, y] = 2                              # dark gray, bottom-right
g = displayio.Group()
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
d.root_group = g
time.sleep(d.time_to_refresh)
d.refresh()
while d.busy:
    time.sleep(0.1)
