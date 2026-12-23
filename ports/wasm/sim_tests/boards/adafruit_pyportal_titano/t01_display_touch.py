# The Titano: its identity, the 480x320 HX8357 display (corners and middle),
# and the touchscreen (touched at 400, 280 at 0.3 s), as on the PyPortal.
import time, board, displayio, sys
print(board.board_id, board.DISPLAY.width, board.DISPLAY.height)
g = displayio.Group()
bmp = displayio.Bitmap(480, 320, 4)
pal = displayio.Palette(4)
pal[0], pal[1], pal[2], pal[3] = 0x000000, 0xFF0000, 0x00FF00, 0x0000FF
for x in range(470, 480):
    for y in range(0, 10):
        bmp[x, y] = 1
for x in range(235, 245):
    for y in range(155, 165):
        bmp[x, y] = 2
for x in range(470, 480):
    for y in range(310, 320):
        bmp[x, y] = 3
g.append(displayio.TileGrid(bmp, pixel_shader=pal))
board.DISPLAY.root_group = g
board.DISPLAY.refresh()
sys.path.append("/sim_tests/boards/adafruit_pyportal_titano/lib")
import adafruit_touchscreen
ts = adafruit_touchscreen.Touchscreen(board.TOUCH_XL, board.TOUCH_XR, board.TOUCH_YD, board.TOUCH_YU,
                                      calibration=((5200, 59000), (5800, 57000)), size=(480, 320))
time.sleep(0.5)
p = ts.touch_point
print("touch", p is not None and abs(p[0] - 400) < 20 and abs(p[1] - 280) < 20)
