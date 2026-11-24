# Frozen modules for the simulated Pico 2 W: the browser variant's set; stand-ins for modules
# the RP2350 build has in C (rp2pio, audiobusio, audiocore, audiomixer, audiomp3, pulseio,
# rotaryio, usb_hid, usb_midi, usb_cdc); and the network modules the CYW43439 gives the board
# (wifi, socketpool, ssl, ipaddress: modules/network_sim).  Libraries such as adafruit_requests
# aren't frozen, as on the board: they go in the drive's lib/.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("rp2pio.py", "../../modules/rp2pio_sim", opt=3)
# sdcardio (a card whose files are the drive's /.sdcard folder, as the PyPortal's), as the real board has it
# for an SD breakout or the Adalogger.  (Audio, PWM on any pin as the MP3 guides use it, is CircuitPython's own:
# WASM_AUDIO_C in mpconfigboard.mk.)
# (audio: CircuitPython's own, in C: WASM_AUDIO_C in mpconfigboard.mk, no Python stand-ins)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
# (usb_hid: CircuitPython's own, in C, over port/usb_hid_sim.c; usb_midi and usb_cdc still stand-ins here)
for name in ("usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
for name in ("wifi", "socketpool", "ssl", "ipaddress", "mdns"):
    module(name + ".py", "../../modules/network_sim", opt=3)
# _bleio: CircuitPython's HCI one (Bluetooth through a co-processor on a UART: an AirLift part), as the real firmware's
module("_bleio.py", "../../modules/ble_sim", opt=3)
