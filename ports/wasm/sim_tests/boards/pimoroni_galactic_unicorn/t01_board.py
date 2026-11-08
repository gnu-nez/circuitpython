# The Galactic Unicorn's identity and pins.
import board, microcontroller, sys, os
print(board.board_id, sys.platform, os.uname().machine)
print(board.COLUMN_CLOCK is microcontroller.pin.GPIO13, board.ROW_BIT_0 is microcontroller.pin.GPIO17, repr(board.SW_A))
print(len([n for n in dir(microcontroller.pin) if n.startswith("GPIO")]), "GPIOs")
