import sys, board
print(board.board_id, "|", sys.implementation._machine)
d = board.DISPLAY
print(type(d).__name__, d.width, d.height, d.rotation)
print(board.EPD_MOSI, board.ACCELEROMETER_INTERRUPT, board.BUTTON_A)
