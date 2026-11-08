# The Stellar Unicorn with the galactic_unicorn library: unicorn() picks the
# StellarUnicorn from board.board_id; five pixels (both halves of the Cosmic's
# folded rows) are read back from the bitstream at the same places.
import sys, board
sys.path.append("/sim_tests/boards/pimoroni_galactic_unicorn/lib")
import galactic_unicorn
gu = galactic_unicorn.unicorn(brightness=1.0)
print(board.board_id, type(gu).__name__, gu.WIDTH, gu.HEIGHT)
gu.set_pixel(0, 0, 255, 0, 0)
gu.set_pixel(15, 0, 0, 255, 0)
gu.set_pixel(7, 8, 0, 0, 255)
gu.set_pixel(0, 15, 255, 255, 0)
gu.set_pixel(15, 15, 255, 255, 255)
