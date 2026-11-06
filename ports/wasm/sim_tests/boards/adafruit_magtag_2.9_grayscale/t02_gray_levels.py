# Four vertical bands, black to white, then a refresh.
import time, board, displayio
d = board.DISPLAY
pal = displayio.Palette(4)
for i, c in enumerate((0x000000, 0x555555, 0xAAAAAA, 0xFFFFFF)):
    pal[i] = c
bmp = displayio.Bitmap(d.width, d.height, 4)
for x in range(d.width):
    for y in range(d.height):
        bmp[x, y] = x * 4 // d.width
g = displayio.Group()
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
d.root_group = g
time.sleep(d.time_to_refresh)
d.refresh()
print("busy after refresh:", d.busy)
while d.busy:
    time.sleep(0.1)
print("busy:", d.busy)
