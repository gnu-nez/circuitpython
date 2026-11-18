# Frozen modules for the simulated MagTag: the browser variant's set, the
# libraries the real board freezes (ports/espressif/boards/
# adafruit_magtag_2.9_grayscale/mpconfigboard.mk: LIS3DH, PortalBase,
# Requests, ConnectionManager, FakeRequests; NeoPixel and Display_Text come
# with the browser variant), and wifi/socketpool/ssl/ipaddress
# (modules/network_sim, D14) standing in for the ESP32-S2's network stack.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("adafruit_lis3dh.py", "../../../../frozen/Adafruit_CircuitPython_LIS3DH", opt=3)
module("adafruit_connection_manager.py", "../../../../frozen/Adafruit_CircuitPython_ConnectionManager", opt=3)
module("adafruit_requests.py", "../../../../frozen/Adafruit_CircuitPython_Requests", opt=3)
module("adafruit_fakerequests.py", "../../../../frozen/Adafruit_CircuitPython_FakeRequests", opt=3)
package("adafruit_portalbase", base_path="../../../../frozen/Adafruit_CircuitPython_PortalBase", opt=3)
for name in ("wifi", "socketpool", "ssl", "ipaddress"):
    module(name + ".py", "../../modules/network_sim", opt=3)
# The modules the real MagTag firmware has as C, Python stand-ins here, as the other boards freeze them
# (tools/fidelity_gate.py found the MagTag had none): audio (its speaker: audioio through the ESP32-S2's DAC,
# audiocore, audiomixer, audiomp3, audiobusio), pulseio, rotaryio, USB (usb_hid, usb_midi, usb_cdc), sdcardio.
for name in ("audiocore", "audioio", "audiomixer", "audiobusio", "audiomp3", "_simaudioout"):
    module(name + ".py", "../../modules/audio_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
for name in ("usb_hid", "usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
