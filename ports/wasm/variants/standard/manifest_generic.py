# The generic standard build (no BOARD): the variant's modules, and argparse (a board's firmware has no
# argparse; a board's manifest includes the variant's manifest.py, not this).
include("$(PORT_DIR)/variants/standard/manifest.py")
require("argparse")
# CircuitPython's own asyncio (frozen/Adafruit_CircuitPython_asyncio, the bundle's 3.1.1), as a user installs it on a
# board: frozen here for CircuitPython's own tests (the generic build: no board's firmware freezes one, D35).
package(
    "asyncio",
    (
        "__init__.py",
        "core.py",
        "event.py",
        "funcs.py",
        "lock.py",
        "stream.py",
        "task.py",
        "traceback.py",
    ),
    base_path="../../../../frozen/Adafruit_CircuitPython_asyncio",
    opt=3,
)
module("adafruit_ticks.py", "../../../../frozen/Adafruit_CircuitPython_Ticks", opt=3)   # (asyncio's requirement)
