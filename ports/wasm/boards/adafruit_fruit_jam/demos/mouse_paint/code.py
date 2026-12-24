# Paint with a USB mouse on the Fruit Jam's monitor, as Fruit Jam apps use one: the display set to 320x240 (a
# picodvi.Framebuffer, made the board's display through supervisor.runtime.display), the mouse found and its cursor
# drawn by adafruit_usb_host_mouse.  Hold the left button to paint, click the right one to clear; the keys 1 to 6 on
# the USB keyboard (which types into the console) pick the colour.
import sys
import bitmaptools
import board
import displayio
import framebufferio
import picodvi
import supervisor
import adafruit_usb_host_mouse

displayio.release_displays()
fb = picodvi.Framebuffer(320, 240, clk_dp=board.CKP, clk_dn=board.CKN, red_dp=board.D0P, red_dn=board.D0N,
                         green_dp=board.D1P, green_dn=board.D1N, blue_dp=board.D2P, blue_dn=board.D2N, color_depth=16)
display = framebufferio.FramebufferDisplay(fb)
supervisor.runtime.display = display

COLOURS = [0x101820, 0xFFFFFF, 0xFF3030, 0xFFB000, 0x30D040, 0x3080FF, 0xC040FF]
palette = displayio.Palette(len(COLOURS))
for i, c in enumerate(COLOURS):
    palette[i] = c
canvas = displayio.Bitmap(display.width, display.height, len(COLOURS))
root = displayio.Group()
root.append(displayio.TileGrid(canvas, pixel_shader=palette))
# A strip at the top showing the colour in use.
swatch = displayio.Bitmap(display.width, 6, len(COLOURS))
swatch.fill(2)
root.append(displayio.TileGrid(swatch, pixel_shader=palette))

mouse = adafruit_usb_host_mouse.find_and_init_boot_mouse()
if mouse is None:
    raise RuntimeError("no USB mouse: choose the keyboard and mouse in the USB host option")
root.append(mouse.tilegrid)
display.root_group = root
print("mouse_paint: hold the left button to paint, right to clear, keys 1-6 for the colour")

colour = 2
last = None
W, H = display.width - 1, display.height - 1


def line(x0, y0, x1, y1):
    bitmaptools.draw_line(canvas, max(0, min(W, x0)), max(0, min(H, y0)), max(0, min(W, x1)), max(0, min(H, y1)), colour)


while True:
    if supervisor.runtime.serial_bytes_available:
        key = sys.stdin.read(1)
        if key in "123456":
            colour = int(key)
            swatch.fill(colour)
            print("colour", colour)
    if mouse.update() is None:
        continue
    x, y = mouse.x, mouse.y
    if "right" in mouse.pressed_btns:
        canvas.fill(0)
        print("cleared")
    if "left" in mouse.pressed_btns:
        if last is None:
            last = (x, y)
        for d in (-1, 0, 1):
            line(last[0] + d, last[1], x + d, y)
            line(last[0], last[1] + d, x, y + d)
        last = (x, y)
    else:
        last = None
