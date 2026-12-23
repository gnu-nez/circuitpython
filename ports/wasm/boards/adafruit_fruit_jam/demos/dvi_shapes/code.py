# Shapes on the Fruit Jam's DVI display (board.DISPLAY, which CircuitPython starts at boot when a monitor answers):
# coloured circles bouncing over four bands of blue, drawn with displayio and vectorio.
import time
import board
import displayio
import vectorio

display = board.DISPLAY
if not display:
    raise RuntimeError("no DVI display: connect a monitor, or set CIRCUITPY_PICODVI_ENABLE = \"always\" in settings.toml")
w, h = display.width, display.height
print("DVI display", w, "x", h)

root = displayio.Group()
for i, color in enumerate((0x000060, 0x002090, 0x2040c0, 0x4060ff)):
    band = displayio.Palette(1)
    band[0] = color
    root.append(vectorio.Rectangle(pixel_shader=band, width=w, height=h // 4 + 1, x=0, y=i * h // 4))

balls = []
for i, color in enumerate((0xff4040, 0x40ff60, 0x4080ff, 0xffd040)):
    p = displayio.Palette(1)
    p[0] = color
    r = 18 + i * 6
    shape = vectorio.Circle(pixel_shader=p, radius=r, x=r + i * 60, y=r + i * 40)
    root.append(shape)
    balls.append([shape, r, 3 + i, 2 + i % 3])
display.root_group = root

while True:
    for ball in balls:
        shape, r, dx, dy = ball
        shape.x += dx
        shape.y += dy
        if not r <= shape.x <= w - r:
            ball[2] = -dx
        if not r <= shape.y <= h - r:
            ball[3] = -dy
    time.sleep(1 / 30)
