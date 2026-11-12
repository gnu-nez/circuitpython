# A board's firmware has only its own modules: the port's jsffi (the generic builds' JavaScript
# bridge) and the generic builds' frozen argparse aren't built into a board at all (so not
# importable and not in help("modules")), as on the board; and os is CircuitPython's own
# (no ilistdir; uname names the chip).
import os
for name in ("jsffi", "argparse"):
    try:
        __import__(name)
        print(name, "imported")
    except ImportError:
        print(name, "not there")
print("os has ilistdir:", hasattr(os, "ilistdir"), "| sysname:", os.uname().sysname)
