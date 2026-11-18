# Frozen modules for the simulated Circuit Playground Bluefruit: the browser
# variant's set; stand-ins for modules the nRF52840 build has in C (_bleio,
# audiocore, audiopwmio for its speaker, audiobusio for the PDM microphone,
# audiomp3, pulseio, rotaryio, usb_hid, usb_midi, usb_cdc).  As on the board,
# adafruit_circuitplayground isn't frozen: guides copy it to lib/.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("_bleio.py", "../../modules/ble_sim", opt=3)
for name in ("audiocore", "audiomixer", "audiopwmio", "_simaudioout", "audiobusio", "audiomp3"):
    module(name + ".py", "../../modules/audio_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
for name in ("usb_hid", "usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
# (sdcardio, as the real firmware has it: tools/fidelity_gate.py)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
