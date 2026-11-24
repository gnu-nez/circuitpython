# Frozen modules for the simulated Feather RP2040 RFM: the browser variant's
# set and stand-ins for modules the RP2040 build has in C (rp2pio, audio,
# pulseio, rotaryio, usb_hid, usb_midi).  The radio is a device model on
# board.SPI() (js/devices/sx1276.mjs); adafruit_rfm9x and adafruit_rfm69 are
# ordinary libraries, as on the board.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("rp2pio.py", "../../modules/rp2pio_sim", opt=3)
# (audiopwmio and sdcardio as the real RP2 firmware has them: tools/fidelity_gate.py)
# (audio: CircuitPython's own, in C: WASM_AUDIO_C in mpconfigboard.mk, audio_c.mk)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
# (usb_hid: CircuitPython's own, in C, over port/usb_hid_sim.c; usb_midi and usb_cdc still stand-ins here)
for name in ("usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
# _bleio: CircuitPython's HCI one (Bluetooth through a co-processor on a UART: an AirLift part), as the real firmware's
module("_bleio.py", "../../modules/ble_sim", opt=3)
