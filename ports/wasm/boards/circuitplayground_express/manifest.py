# What the real Circuit Playground Express freezes (its mpconfigboard.mk):
# CircuitPlayground (the frozen_cpx set), HID, LIS3DH, NeoPixel, Thermistor.
package("adafruit_circuitplayground", base_path="../../../../frozen/Adafruit_CircuitPython_CircuitPlayground/frozen_cpx", opt=3)
package("adafruit_hid", base_path="../../../../frozen/Adafruit_CircuitPython_HID", opt=3)
module("adafruit_lis3dh.py", "../../../../frozen/Adafruit_CircuitPython_LIS3DH", opt=3)
module("neopixel.py", "../../../../frozen/Adafruit_CircuitPython_NeoPixel", opt=3)
module("adafruit_thermistor.py", "../../../../frozen/Adafruit_CircuitPython_Thermistor", opt=3)
# audiocore and audioio (C modules on the real board), simulated in Python
# and silent for now: modules/audio_sim.
for name in ("audiocore", "audioio"):
    module(name + ".py", "../../modules/audio_sim", opt=3)
