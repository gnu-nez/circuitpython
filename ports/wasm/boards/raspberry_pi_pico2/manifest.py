# Frozen modules for the simulated Pico 2: the Pico 2 W's set less the network modules (the Pico 2 has
# no Wi-Fi chip, and its firmware no wifi, socketpool, ssl, ipaddress or mdns): the browser variant's
# set; stand-ins for modules the RP2350 build has in C (rp2pio, pulseio, rotaryio); sdcardio.
# Libraries aren't frozen, as on the board: they go in the drive's lib/.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("rp2pio.py", "../../modules/rp2pio_sim", opt=3)
# sdcardio (a card whose files are the drive's /.sdcard folder), as the real board has it for an SD breakout.
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
# _bleio: CircuitPython's HCI one (Bluetooth through a co-processor on a UART: an AirLift part), as the real firmware's
module("_bleio.py", "../../modules/ble_sim", opt=3)
