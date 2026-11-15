# The board module can't be written, as on a board: a slip like "board.LED = True" (for
# "led.value = True") raises AttributeError.  Review finding R31: on the generic board it was
# accepted and stayed for every later run (the table is the build's own static memory), and a
# new name (board.FOO = 1) hung the board.
import board

for name, value in (("LED", True), ("FOO", 1)):
    try:
        setattr(board, name, value)
        print("board.%s = %r was accepted" % (name, value))
    except AttributeError as e:
        print("board.%s = %r:" % (name, value), repr(e))
try:
    del board.D7
    print("del board.D7 was accepted")
except AttributeError as e:
    print("del board.D7:", repr(e))
print(type(board.LED).__name__, type(board.D7).__name__, hasattr(board, "FOO"))
