# The Pico DVI Sock guide's framebuffer (320x240, 16-bit) with a red bar, shown through framebufferio; the
# picture kept up a while (when code.py ends, CircuitPython puts its terminal on the display).
import board, picodvi, framebufferio, displayio, time
fb = picodvi.Framebuffer(320, 240, clk_dp=board.GP14, clk_dn=board.GP15, red_dp=board.GP12, red_dn=board.GP13,
                         green_dp=board.GP18, green_dn=board.GP19, blue_dp=board.GP16, blue_dn=board.GP17, color_depth=16)
display = framebufferio.FramebufferDisplay(fb, auto_refresh=False)
bmp = displayio.Bitmap(320, 240, 2)
pal = displayio.Palette(2)
pal[0] = 0x000000
pal[1] = 0xFF0000
for x in range(40, 120):
    for y in range(100, 110):
        bmp[x, y] = 1
g = displayio.Group()
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
display.root_group = g
display.refresh()
print("drawn")
time.sleep(30)
