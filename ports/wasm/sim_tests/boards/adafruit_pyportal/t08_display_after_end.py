# When a program ends, a display that redraws by itself goes back to the terminal, as on a
# board (CircuitPython's cleanup_after_vm resets the displays).  Review finding R43: the VM
# was kept, with the program's last picture up.  The device's file (devices.mjs) looks at the
# screen while the program runs and again after it has ended.
import board, displayio, time
g = displayio.Group()
p = displayio.Palette(1)
p[0] = 0xFF0000
g.append(displayio.TileGrid(displayio.Bitmap(320, 240, 1), pixel_shader=p))
board.DISPLAY.root_group = g
board.DISPLAY.refresh()
print("red")
time.sleep(0.3)
