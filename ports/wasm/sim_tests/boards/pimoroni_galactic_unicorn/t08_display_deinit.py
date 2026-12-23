# The matrix turned off while its display is still refreshing in the background:
# framebufferio asks the matrix for its buffer, gets an empty one and draws
# nothing.  Before, the matrix raised "Object has been deinitialized" there,
# where nothing could catch it: the simulated board stopped ("uncaught NLR"), and
# a real one would restart in safe mode, at the latest after code.py, when the
# displays are reset.  Then the library: its deinit releases the display, so a
# second unicorn(display=True) can be made (before: "Too many displays"), and a
# second deinit does nothing.
import sys, time, board, displayio, framebufferio, unicornmatrix
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
m = unicornmatrix.UnicornMatrix(53, 11, column_clock=board.COLUMN_CLOCK, column_data=board.COLUMN_DATA, row_bit_0=board.ROW_BIT_0)
d = framebufferio.FramebufferDisplay(m)
time.sleep(0.2)
m.deinit()
time.sleep(0.3)
print("matrix off under its display: the program goes on")
displayio.release_displays()
gu = galactic_unicorn.unicorn(display=True)
time.sleep(0.2)
gu.deinit()
gu.deinit()
gu = galactic_unicorn.unicorn(display=True)
time.sleep(0.2)
print("the library's deinit, twice, then another display:", gu.display.width, gu.display.height)
