# supervisor.runtime.display is the board's built-in display, as on a board
# (guides use it instead of board.DISPLAY), and its rotation can be set.
import board, supervisor
d = supervisor.runtime.display
print(d is board.DISPLAY, type(d).__name__)
d.rotation = 0
print(d.rotation, d.width, d.height)
d.rotation = 270
print(d.rotation, d.width, d.height)
