# Frozen modules for the simulated PyPortal: the browser variant's set and the
# libraries the real board freezes (ports/atmel-samd/boards/pyportal/
# mpconfigboard.mk: ConnectionManager, PortalBase, Requests, ESP32SPI,
# NeoPixel, Display_Text, FakeRequests).  No native wifi: the network is the
# ESP32 coprocessor's, through adafruit_esp32spi.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("adafruit_connection_manager.py", "../../../../frozen/Adafruit_CircuitPython_ConnectionManager", opt=3)
module("adafruit_requests.py", "../../../../frozen/Adafruit_CircuitPython_Requests", opt=3)
module("adafruit_fakerequests.py", "../../../../frozen/Adafruit_CircuitPython_FakeRequests", opt=3)
package("adafruit_portalbase", base_path="../../../../frozen/Adafruit_CircuitPython_PortalBase", opt=3)
package("adafruit_esp32spi", base_path="../../../../frozen/Adafruit_CircuitPython_ESP32SPI", opt=3)
# C modules on the real board, Python stand-ins here: audiocore, audioio and
# audiomp3 (sound through _simaudio; MP3s decoded by the page), pulseio, rotaryio, usb_hid, usb_midi, and
# sdcardio (a card whose files are the drive's /.sdcard folder).
for name in ("audiocore", "audiomixer", "audioio", "_simaudioout", "audiomp3", "audiobusio"):   # (audiobusio as the real firmware has it)
    module(name + ".py", "../../modules/audio_sim", opt=3)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
for name in ("usb_hid", "usb_midi", "usb_cdc"):
    module(name + ".py", "../../modules/usb_sim", opt=3)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
# _bleio: BLE through the AirLift (HCI), on the simulated air (modules/ble_sim).
module("_bleio.py", "../../modules/ble_sim", opt=3)
