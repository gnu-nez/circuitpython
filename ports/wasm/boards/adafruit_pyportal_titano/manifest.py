# Frozen modules for the simulated PyPortal: the browser variant's set and the
# libraries the real board freezes (ports/atmel-samd/boards/pyportal/
# mpconfigboard.mk: ConnectionManager, PortalBase, Requests, ESP32SPI,
# NeoPixel, Display_Text, FakeRequests).  No native wifi: the network is the
# ESP32 coprocessor's, through adafruit_esp32spi.
include("$(PORT_DIR)/variants/browser/manifest.py")
# Frozen into the real firmware (its FROZEN_MPY_DIRS), as the variant's manifest no longer does for every board (D35).
module("neopixel.py", "../../../../frozen/Adafruit_CircuitPython_NeoPixel", opt=3),
package(
    "adafruit_display_text",
    (
        "__init__.py",
        "bitmap_label.py",
        "label.py",
        "outlined_label.py",
        "scrolling_label.py",
        "text_box.py",
    ),
    base_path="../../../../frozen/Adafruit_CircuitPython_Display_Text",
    opt=3,
),
module("adafruit_connection_manager.py", "../../../../frozen/Adafruit_CircuitPython_ConnectionManager", opt=3)
module("adafruit_requests.py", "../../../../frozen/Adafruit_CircuitPython_Requests", opt=3)
module("adafruit_fakerequests.py", "../../../../frozen/Adafruit_CircuitPython_FakeRequests", opt=3)
package("adafruit_portalbase", base_path="../../../../frozen/Adafruit_CircuitPython_PortalBase", opt=3)
package("adafruit_esp32spi", base_path="../../../../frozen/Adafruit_CircuitPython_ESP32SPI", opt=3)
# C modules on the real board, Python stand-ins here: audiocore, audioio and
# audiomp3 (sound through _simaudio; MP3s decoded by the page), pulseio, rotaryio, usb_hid, usb_midi, and
# sdcardio (a card whose files are the drive's /.sdcard folder).
# (audio: CircuitPython's own, in C: WASM_AUDIO_C in mpconfigboard.mk, audio_c.mk)
module("pulseio.py", "../../modules/pulseio_sim", opt=3)
module("rotaryio.py", "../../modules/rotaryio_sim", opt=3)
# (usb_hid, usb_midi, usb_cdc: CircuitPython's own, in C, over port/usb_hid_sim.c, usb_midi_sim.c, usb_cdc_sim.c)
module("sdcardio.py", "../../modules/sdcard_sim", opt=3)
# _bleio: BLE through the AirLift (HCI), on the simulated air (modules/ble_sim).
module("_bleio.py", "../../modules/ble_sim", opt=3)
