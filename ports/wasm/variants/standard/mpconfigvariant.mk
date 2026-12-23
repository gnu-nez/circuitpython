# This is the default variant when you `make` the wasm port.

FROZEN_MANIFEST ?= $(VARIANT_DIR)/manifest_generic.py
# The generic standard build's frozen libraries (manifest_generic.py: CircuitPython's asyncio and what it needs).
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_asyncio frozen/Adafruit_CircuitPython_Ticks
