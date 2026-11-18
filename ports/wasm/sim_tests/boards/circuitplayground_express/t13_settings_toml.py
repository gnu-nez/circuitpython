# A real CPX reads no settings.toml (CircuitPython turns it off on the SAMD21): os.getenv raises
# NotImplementedError there, whatever the drive holds.
import os
try:
    print(os.getenv("CIRCUITPY_WIFI_SSID", "default"))
except NotImplementedError:
    print("os.getenv: NotImplementedError")
