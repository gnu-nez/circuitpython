# time.sleep() must last its full time even while the e-paper finishes a
# refresh in the background (the background work's own short delays must not
# end the sleep early).  Found through the MagTag Slideshow guide.
import time, board, displayio
# (A wall-clock time: up to 0.15 s long is the machine's load, and prints as meant; short of it by more than
# rounding (ended early) prints what it was, and fails.)
def at(t, want):
    return want if -0.05 <= t - want <= 0.15 else round(t, 2)
d = board.DISPLAY
d.root_group = displayio.Group()
d.refresh()
t = time.monotonic()
time.sleep(3)
print("slept", at(time.monotonic() - t, 3.0))
