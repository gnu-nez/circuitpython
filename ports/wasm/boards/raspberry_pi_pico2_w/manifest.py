# Frozen modules for the simulated Pico 2 W: the browser variant's set; stand-ins for modules
# the RP2350 build has in C (rp2pio, audiobusio, audiocore, audiomixer, audiomp3, pulseio,
# rotaryio, usb_hid, usb_midi, usb_cdc); and the network modules the CYW43439 gives the board
# (wifi, socketpool, ssl, ipaddress: modules/network_sim).  Libraries such as adafruit_requests
# aren't frozen, as on the board: they go in the drive's lib/.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("rp2pio.py", "../../modules/rp2pio_sim", opt=3)
# audiopwmio too (the RP2350 build has it: PWM audio on any pin, as the MP3 guides use), with the
# audio output it shares with audioio (_simaudioout); and sdcardio (a card whose files are the drive's
# /.sdcard folder, as the PyPortal's), as the real board has it for an SD breakout or the Adalogger.
for name in ("audiocore", "audiomixer", "audiobusio", "audiomp3", "audiopwmio", "_simaudioout"):
    module(name + ".py", "../../modules/audio_sim", opt=3)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
for name in ("usb_hid", "usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
for name in ("wifi", "socketpool", "ssl", "ipaddress"):
    module(name + ".py", "../../modules/network_sim", opt=3)
