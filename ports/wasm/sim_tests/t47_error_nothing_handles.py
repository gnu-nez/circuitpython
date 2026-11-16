# An exception raised while CircuitPython prints a traceback (here the argument's __repr__ raises)
# has nothing to handle it: on a board it ends in nlr_jump_fail, a restart into safe mode.  The
# simulator prints it, says so and stops the board (review finding R35: the frame took it for a
# pause, and the next frame ran the finished program again).
class Bad:
    def __repr__(self):
        raise ValueError("bad repr")
print("before")
raise Exception(Bad())
