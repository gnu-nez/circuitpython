# The CPX has the modules its real firmware has: alarm, keypad and traceback
# aren't there (ImportError, as on the board), and help("modules") doesn't
# list them; its os.uname().sysname is "CircuitPython", as every board's since CircuitPython 11 (it named the chip).
import os
for name in ("alarm", "keypad", "traceback", "asyncio", "board", "digitalio"):
    try:
        __import__(name)
        print(name, "yes")
    except ImportError:
        print(name, "no")
print(os.uname().sysname)
