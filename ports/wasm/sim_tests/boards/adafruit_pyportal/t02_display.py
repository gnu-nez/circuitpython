# displayio on the ILI9341: a white background with a red, a green and a blue
# band, then a blue block bottom right.
import time, board, displayio
g = displayio.Group()
bmp = displayio.Bitmap(320, 240, 4)
pal = displayio.Palette(4)
pal[0], pal[1], pal[2], pal[3] = 0xFFFFFF, 0xFF0000, 0x00FF00, 0x0000FF
for x in range(320):
    for y in range(100, 140):
        bmp[x, y] = 1 if x < 107 else 2 if x < 214 else 3
for x in range(300, 320):
    for y in range(220, 240):
        bmp[x, y] = 3
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
board.DISPLAY.root_group = g
time.sleep(0.5)
print("drawn")
