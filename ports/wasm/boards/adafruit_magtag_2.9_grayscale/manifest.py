# Frozen modules for the simulated MagTag: the browser variant's set plus the
# LIS3DH driver, which the real board also freezes.  (The real board also
# freezes PortalBase, Requests, ConnectionManager and FakeRequests; they need
# Wi-Fi, which the simulator doesn't have.)
include("$(PORT_DIR)/variants/browser/manifest.py")
module("adafruit_lis3dh.py", "../../../../frozen/Adafruit_CircuitPython_LIS3DH", opt=3)
