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
