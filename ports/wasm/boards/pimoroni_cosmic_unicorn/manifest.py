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
# (audio: CircuitPython's own, in C: WASM_AUDIO_C in mpconfigboard.mk, audio_c.mk)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
# (usb_hid: CircuitPython's own, in C, over port/usb_hid_sim.c; usb_midi and usb_cdc still stand-ins here)
for name in ("usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
for name in ("wifi", "socketpool", "ssl", "ipaddress", "mdns"):
    module(name + ".py", "../../modules/network_sim", opt=3)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
# _bleio: CircuitPython's HCI one (Bluetooth through a co-processor on a UART: an AirLift part), as the real firmware's
module("_bleio.py", "../../modules/ble_sim", opt=3)
