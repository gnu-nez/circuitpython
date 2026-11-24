# What the real Circuit Playground Express freezes (its mpconfigboard.mk):
# CircuitPlayground (the frozen_cpx set), HID, LIS3DH, NeoPixel, Thermistor.
package("adafruit_circuitplayground", base_path="../../../../frozen/Adafruit_CircuitPython_CircuitPlayground/frozen_cpx", opt=3)
package("adafruit_hid", base_path="../../../../frozen/Adafruit_CircuitPython_HID", opt=3)
module("adafruit_lis3dh.py", "../../../../frozen/Adafruit_CircuitPython_LIS3DH", opt=3)
module("neopixel.py", "../../../../frozen/Adafruit_CircuitPython_NeoPixel", opt=3)
module("adafruit_thermistor.py", "../../../../frozen/Adafruit_CircuitPython_Thermistor", opt=3)
# (audio: CircuitPython's own, in C, as on the real board: audiocore, audioio, audiobusio with the microphone;
# WASM_AUDIO_C in mpconfigboard.mk, audio_c.mk.)
# usb_hid, usb_midi and pulseio: C modules on the real board, Python stand-ins here (modules/usb_sim, pulseio_sim).
# (usb_hid still the stand-in on the CPX: its standard variant doesn't read mpconfigvariant_modules.mk, where
# CircuitPython's own is built for the other boards: FUTURE-WORK)
for name in ("usb_hid", "usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
