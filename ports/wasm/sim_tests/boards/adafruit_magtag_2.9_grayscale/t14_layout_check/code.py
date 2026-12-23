# Layout check for the simulator's MagTag (also runs unchanged on a real MagTag).
# Shows the 4 panel gray levels, terminalio text at two scales, and reacts to buttons A-D
# with a label update and a NeoPixel, refreshing no faster than the panel allows.
import time

import board
import digitalio
import displayio
import keypad
import neopixel
import terminalio
from adafruit_display_text import label

display = board.DISPLAY
group = displayio.Group()

background = displayio.Bitmap(display.width, display.height, 1)
white = displayio.Palette(1)
white[0] = 0xFFFFFF
group.append(displayio.TileGrid(background, pixel_shader=white))

grays = displayio.Palette(4)
for index, color in enumerate((0x000000, 0x555555, 0xAAAAAA, 0xFFFFFF)):
    grays[index] = color
swatches = displayio.Bitmap(4 * 44 + 1, 28, 4)
for x in range(swatches.width):
    for y in range(swatches.height):
        edge = x % 44 == 0 or y in (0, swatches.height - 1)
        swatches[x, y] = 0 if edge else min(x // 44, 3)  # black outline, then levels 0-3
group.append(displayio.TileGrid(swatches, pixel_shader=grays, x=8, y=94))

title = label.Label(terminalio.FONT, text="MagTag layout check", color=0x000000, scale=2, x=8, y=16)
status = label.Label(terminalio.FONT, text="Press a button (A-D)", color=0x000000, x=8, y=52)
for item in (title, status):
    group.append(item)
for level in range(4):  # level numbers above the swatches
    group.append(label.Label(terminalio.FONT, text=str(level), color=0x000000, x=8 + 44 * level + 19, y=84))
display.root_group = group

neopixel_power = digitalio.DigitalInOut(board.NEOPIXEL_POWER)
neopixel_power.switch_to_output(False)  # active low: powers the NeoPixels
pixels = neopixel.NeoPixel(board.NEOPIXEL, 4, brightness=0.3)
keys = keypad.Keys((board.BUTTON_A, board.BUTTON_B, board.BUTTON_C, board.BUTTON_D),
                   value_when_pressed=False, pull=True)
colors = (0xFF0000, 0x00FF00, 0x0000FF, 0xFFFFFF)

needs_refresh = True
while True:
    event = keys.events.get()
    if event and event.pressed:
        name = "ABCD"[event.key_number]
        status.text = f"Button {name} pressed at {time.monotonic() % 1000:.1f} s"
        pixels.fill(0)
        pixels[event.key_number] = colors[event.key_number]
        needs_refresh = True
    if needs_refresh and display.time_to_refresh == 0 and not display.busy:
        display.refresh()
        needs_refresh = False
    time.sleep(0.05)
