# The library with displayio (display=True), as the page's displayio demo uses
# it: a red circle and a green label on the native module's display.
import sys, time, displayio, terminalio, vectorio
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
from adafruit_display_text import label
gu = galactic_unicorn.unicorn(brightness=1.0, display=True)
group = displayio.Group()
palette = displayio.Palette(1)
palette[0] = 0xFF0000
group.append(vectorio.Circle(pixel_shader=palette, radius=3, x=gu.WIDTH - 5, y=gu.HEIGHT // 2))
group.append(label.Label(terminalio.FONT, text="Hi", color=0x00FF00, x=0, y=gu.HEIGHT // 2 - 1))
gu.display.root_group = group
time.sleep(0.5)
print("display", gu.display.width, gu.display.height)
