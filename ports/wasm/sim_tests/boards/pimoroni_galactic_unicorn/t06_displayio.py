# displayio on the matrix: the native unicornmatrix module as the framebuffer
# of a framebufferio.FramebufferDisplay; a Bitmap (corners and middle) and a
# terminalio label, drawn by displayio's own refresh (auto_refresh), then the
# display's brightness at 0.5 (the colours read back at half).
import sys, time, board, displayio, framebufferio, terminalio, unicornmatrix
# (adafruit_display_text from the suite's lib, as a board's /lib: the real firmware freezes none, D35)
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
from adafruit_display_text import label
matrix = unicornmatrix.UnicornMatrix(53, 11, column_clock=board.COLUMN_CLOCK,
                                     column_data=board.COLUMN_DATA, row_bit_0=board.ROW_BIT_0)
display = framebufferio.FramebufferDisplay(matrix)
print("display", display.width, display.height)
group = displayio.Group()
bmp = displayio.Bitmap(53, 11, 4)
pal = displayio.Palette(4)
pal[0], pal[1], pal[2], pal[3] = 0x000000, 0xFF0000, 0x00FF00, 0x0000FF
bmp[0, 0], bmp[52, 0], bmp[52, 10] = 1, 2, 3
group.append(displayio.TileGrid(bmp, pixel_shader=pal))
group.append(label.Label(terminalio.FONT, text="Hi", color=0xFFFFFF, x=20, y=5))
display.root_group = group
time.sleep(0.3)
display.brightness = 0.5
time.sleep(0.3)
print("brightness", display.brightness)
