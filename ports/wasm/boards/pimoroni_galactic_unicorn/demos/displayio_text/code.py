# displayio on a Unicorn: the galactic_unicorn library with display=True
# (the native unicornmatrix module under framebufferio), a scrolling label
# and a shape, drawn by displayio; A changes the colour, Lux +/- the brightness.
import time
import terminalio
import vectorio
import displayio
import galactic_unicorn
from adafruit_display_text import label

gu = galactic_unicorn.unicorn(brightness=0.6, display=True)
group = displayio.Group()
dot_palette = displayio.Palette(1)
dot_palette[0] = 0xFF4000
group.append(vectorio.Circle(pixel_shader=dot_palette, radius=3, x=gu.WIDTH - 5, y=gu.HEIGHT // 2))
text = label.Label(terminalio.FONT, text="Hello from displayio!", color=0x00C0FF, y=gu.HEIGHT // 2 - 1)
group.append(text)
gu.display.root_group = group

colours = (0x00C0FF, 0xFF00FF, 0x80FF00, 0xFFFFFF)
c, x = 0, gu.WIDTH
while True:
    if gu.is_pressed(gu.SWITCH_A):
        c = (c + 1) % len(colours)
        text.color = colours[c]
        time.sleep(0.2)
    if gu.is_pressed(gu.SWITCH_BRIGHTNESS_UP):
        gu.brightness = min(1.0, gu.brightness + 0.05)
    if gu.is_pressed(gu.SWITCH_BRIGHTNESS_DOWN):
        gu.brightness = max(0.05, gu.brightness - 0.05)
    x -= 1
    if x < -text.bounding_box[2]:
        x = gu.WIDTH
    text.x = x
    time.sleep(0.04)
