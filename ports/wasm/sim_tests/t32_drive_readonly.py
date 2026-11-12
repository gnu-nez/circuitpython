# CIRCUITPY, as on a board with USB: without a boot.py that remounts it, code
# can read the drive but not write it.  storage.remount from code.py: a board
# with USB connected refuses it (CircuitPython's USB MSC lock); this port has no
# USB stack, so CircuitPython's own storage allows it, and the port says what a
# board would do.
import os
import storage

print("readonly:", storage.getmount("/").readonly)
for what, act in (("open w", lambda: open("/t32.txt", "w")), ("mkdir", lambda: os.mkdir("/t32dir")),
                  ("rename", lambda: os.rename("/code.py", "/x.py")), ("remove", lambda: os.remove("/code.py"))):
    try:
        act()
        print(what, "allowed")
    except OSError as e:
        print(what, "refused:", e.errno == 30)
try:
    storage.remount("/", readonly=False)
    print("remount allowed")
except RuntimeError as e:
    print("remount:", e)
print("read:", len(open(__file__).read()) > 0)
