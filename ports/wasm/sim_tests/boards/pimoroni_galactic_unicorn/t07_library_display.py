# The library with displayio (display=True): a label in magenta on the
# native module's display, with button A still read through the library.
import sys, time, terminalio
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
from adafruit_display_text import label
gu = galactic_unicorn.unicorn(brightness=1.0, display=True)
gu.display.root_group = label.Label(terminalio.FONT, text="OK", color=0xFF00FF, x=1, y=4)
time.sleep(0.5)
print("A", gu.is_pressed(gu.SWITCH_A), "brightness", round(gu.brightness, 2))
try:
    gu.set_pixel(0, 0, 255, 0, 0)
except RuntimeError as e:
    print("set_pixel:", e)
