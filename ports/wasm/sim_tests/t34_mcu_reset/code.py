# microcontroller.reset() restarts the chip: the program stops there, boot.py runs
# again, then code.py, and the drive's files stay (a marker file says which run this is).
import os
import microcontroller

try:
    os.stat("/reset_marker")
    os.remove("/reset_marker")
    print("code.py again, after the reset")
except OSError:
    with open("/reset_marker", "w") as f:
        f.write("1")
    print("code.py, resetting")
    microcontroller.reset()
    print("not reached")
