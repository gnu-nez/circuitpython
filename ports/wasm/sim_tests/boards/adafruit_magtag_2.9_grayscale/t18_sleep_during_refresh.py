# time.sleep() must last its full time even while the e-paper finishes a
# refresh in the background (the background work's own short delays must not
# end the sleep early).  Found through the MagTag Slideshow guide.
import time, board, displayio
d = board.DISPLAY
d.root_group = displayio.Group()
d.refresh()
t = time.monotonic()
time.sleep(3)
print("slept", round(time.monotonic() - t, 1))
