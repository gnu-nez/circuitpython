# microcontroller.reset() restarts the chip: the program stops there, boot.py runs
# again, then code.py, and the drive's files stay (a marker file says which run this is).
# cpu.reset_reason says what the last reset was (review finding R32: it stayed POWER_ON).
# After the reset the board runs boot.py and then the drive's code.py, as after any reset, so when code.py ends it
# prints "Code done running." (a chip reset since D36: the old in-place reset never said so).
import os
import microcontroller

try:
    os.stat("/reset_marker")
    os.remove("/reset_marker")
    print("code.py again, after the reset:", microcontroller.cpu.reset_reason)
except OSError:
    with open("/reset_marker", "w") as f:
        f.write("1")
    print("code.py, resetting; the last reset:", microcontroller.cpu.reset_reason)
    microcontroller.reset()
    print("not reached")
