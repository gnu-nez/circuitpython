# Frozen modules for the simulated Circuit Playground Bluefruit: the browser
# variant's set; stand-ins for modules the nRF52840 build has in C (_bleio,
# audiocore, audiopwmio for its speaker, audiobusio for the PDM microphone,
# audiomp3, pulseio, rotaryio, usb_hid, usb_midi, usb_cdc).  As on the board,
# adafruit_circuitplayground isn't frozen: guides copy it to lib/.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("_bleio.py", "../../modules/ble_sim", opt=3)
# (audio: CircuitPython's own, in C: WASM_AUDIO_C in mpconfigboard.mk, audio_c.mk)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
# (usb_hid: CircuitPython's own, in C, over port/usb_hid_sim.c; usb_midi and usb_cdc still stand-ins here)
for name in ("usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
# (sdcardio, as the real firmware has it: tools/fidelity_gate.py)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
