# PyPortal Titano: draw on the whole 480x320 display, and follow a finger on the touchscreen.
import time, board, displayio, terminalio, digitalio, analogio
from adafruit_display_text import label

W, H = board.DISPLAY.width, board.DISPLAY.height   # 480 x 320 on the Titano
g = displayio.Group()
bg = displayio.Bitmap(W, H, 1)
pal = displayio.Palette(1)
pal[0] = 0x102040
g.append(displayio.TileGrid(bg, pixel_shader=pal))
dot_bmp = displayio.Bitmap(12, 12, 1)
dot_pal = displayio.Palette(1)
dot_pal[0] = 0xFFD000
dot = displayio.TileGrid(dot_bmp, pixel_shader=dot_pal, x=W // 2 - 6, y=H // 2 - 6)
g.append(dot)
title = label.Label(terminalio.FONT, text="Hello from the PyPortal Titano", color=0xFFFFFF, scale=2, x=20, y=24)
where = label.Label(terminalio.FONT, text="touch the screen", color=0xA0C0FF, scale=2, x=20, y=H - 24)
g.append(title)
g.append(where)
board.DISPLAY.root_group = g

def touch_point():
    # adafruit_touchscreen's measurement, with the PyPortal's calibration, scaled to the screen
    with digitalio.DigitalInOut(board.TOUCH_XR) as xp:
        xp.switch_to_output(False)
        with digitalio.DigitalInOut(board.TOUCH_YD) as ym:
            ym.switch_to_output(True)
            with analogio.AnalogIn(board.TOUCH_XL) as xm:
                z1 = xm.value
            with analogio.AnalogIn(board.TOUCH_YU) as yp:
                z2 = yp.value
    if 65535 - (z2 - z1) < 10000:
        return None
    with digitalio.DigitalInOut(board.TOUCH_YU) as yp, digitalio.DigitalInOut(board.TOUCH_YD) as ym:
        with analogio.AnalogIn(board.TOUCH_XR) as xp:
            yp.switch_to_output(True); ym.switch_to_output(False)
            x = xp.value
    with digitalio.DigitalInOut(board.TOUCH_XR) as xp, digitalio.DigitalInOut(board.TOUCH_XL) as xm:
        with analogio.AnalogIn(board.TOUCH_YU) as yp:
            xp.switch_to_output(True); xm.switch_to_output(False)
            y = yp.value
    return (int((x - 5200) / 53800 * (W - 1)), int((y - 5800) / 51200 * (H - 1)))

while True:
    p = touch_point()
    if p:
        dot.x, dot.y = p[0] - 6, p[1] - 6
        where.text = "touch at %d, %d" % p
    time.sleep(0.03)
