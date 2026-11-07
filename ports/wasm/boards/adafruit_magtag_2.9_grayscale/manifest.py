# Frozen modules for the simulated MagTag: the browser variant's set, the
# libraries the real board freezes (ports/espressif/boards/
# adafruit_magtag_2.9_grayscale/mpconfigboard.mk: LIS3DH, PortalBase,
# Requests, ConnectionManager, FakeRequests; NeoPixel and Display_Text come
# with the browser variant), and offline wifi/socketpool/ssl/ipaddress
# (modules/offline_network) standing in for the ESP32-S2's network stack.
include("$(PORT_DIR)/variants/browser/manifest.py")
module("adafruit_lis3dh.py", "../../../../frozen/Adafruit_CircuitPython_LIS3DH", opt=3)
module("adafruit_connection_manager.py", "../../../../frozen/Adafruit_CircuitPython_ConnectionManager", opt=3)
module("adafruit_requests.py", "../../../../frozen/Adafruit_CircuitPython_Requests", opt=3)
module("adafruit_fakerequests.py", "../../../../frozen/Adafruit_CircuitPython_FakeRequests", opt=3)
package("adafruit_portalbase", base_path="../../../../frozen/Adafruit_CircuitPython_PortalBase", opt=3)
for name in ("wifi", "socketpool", "ssl", "ipaddress"):
    module(name + ".py", "../../modules/offline_network", opt=3)
