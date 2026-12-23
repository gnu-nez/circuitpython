# The DMA transfer size matters as on the board: the library loops the
# bitstream as 32-bit words (Pimoroni's DMA does too); looped as a bytearray
# (8-bit transfers, each byte repeated across a FIFO word) the matrix shows
# garbage.  The model is read at 0.3 s (32-bit) and at the end (8-bit).
import sys, time
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
gu = galactic_unicorn.GalacticUnicorn(brightness=1.0)
gu.set_pixel(5, 5, 255, 0, 0)
time.sleep(0.5)
gu._sm.stop_background_write()
gu._sm.background_write(loop=gu._bitstream)
time.sleep(0.2)
