# Frozen modules for the simulated Galactic Unicorn: the browser variant's
# set; stand-ins for modules the RP2040 build has in C (rp2pio, audiobusio,
# audiocore, audioio-style playback through audiobusio.I2SOut, pulseio,
# rotaryio, usb_hid, usb_midi); and the network modules (the Pico W's wifi,
# modules/network_sim).  The galactic_unicorn library itself is a normal
# library (boards/pimoroni_galactic_unicorn/lib), copied to the drive's lib/.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("adafruit_connection_manager.py", "../../../../frozen/Adafruit_CircuitPython_ConnectionManager", opt=3)
module("adafruit_requests.py", "../../../../frozen/Adafruit_CircuitPython_Requests", opt=3)
module("rp2pio.py", "../../modules/rp2pio_sim", opt=3)
# (audiopwmio and sdcardio as the real RP2 firmware has them: tools/fidelity_gate.py)
for name in ("audiocore", "audiomixer", "audiobusio", "audiomp3", "audiopwmio", "_simaudioout"):
    module(name + ".py", "../../modules/audio_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
for name in ("usb_hid", "usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
for name in ("wifi", "socketpool", "ssl", "ipaddress"):
    module(name + ".py", "../../modules/network_sim", opt=3)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
