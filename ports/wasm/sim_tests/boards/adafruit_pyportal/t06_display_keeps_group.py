# What only a display refers to has to survive a collection: CircuitPython's gc_collect marks it
# (main.c: displayio_gc_collect), the displays being static memory the collector doesn't scan.
# Here the root group: nothing in Python keeps it once show() returns.
import board, displayio, gc, time
def show():
    g = displayio.Group()
    inner = displayio.Group()
    bmp = displayio.Bitmap(8, 8, 2)
    pal = displayio.Palette(2)
    pal[1] = 0xFFFFFF
    inner.append(displayio.TileGrid(bmp, pixel_shader=pal))
    g.append(inner)
    board.DISPLAY.root_group = g
show()
for _ in range(3):
    list(map(lambda _: gc.collect(), [0]))   # not straight from Python: collected at the next frame's start
    time.sleep(0.02)
    junk = [bytearray(b"\xff" * 48) for _ in range(400)]   # use again whatever was freed
rg = board.DISPLAY.root_group
print(type(rg).__name__, len(rg), type(rg[0]).__name__, len(rg[0]), type(rg[0][0]).__name__)
board.DISPLAY.refresh()
print("refreshed")
