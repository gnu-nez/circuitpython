# Frozen modules for the simulated Feather RP2040 RFM: none of the bundle's libraries (its real firmware freezes
# none: D35), only stand-ins for modules the RP2040 build has in C (rp2pio, pulseio, rotaryio).  The radio is a device model on
# board.SPI() (js/devices/sx1276.mjs); adafruit_rfm9x and adafruit_rfm69 are
# ordinary libraries, as on the board.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("rp2pio.py", "../../modules/rp2pio_sim", opt=3)
# (audiopwmio and sdcardio as the real RP2 firmware has them: tools/fidelity_gate.py)
# (audio: CircuitPython's own, in C: WASM_AUDIO_C in mpconfigboard.mk, audio_c.mk)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
# (usb_hid, usb_midi, usb_cdc: CircuitPython's own, in C, over port/usb_hid_sim.c, usb_midi_sim.c, usb_cdc_sim.c)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
# _bleio: CircuitPython's HCI one (Bluetooth through a co-processor on a UART: an AirLift part), as the real firmware's
module("_bleio.py", "../../modules/ble_sim", opt=3)
