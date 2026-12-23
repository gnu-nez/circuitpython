import os
for key in ("CIRCUITPY_WIFI_SSID", "NUMBER", "QUOTED", "IGNORED", "MISSING"):
    print(key, repr(os.getenv(key)))
print(os.getenv("MISSING", "default"))
