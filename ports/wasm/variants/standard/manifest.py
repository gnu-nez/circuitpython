include("$(PORT_DIR)/variants/manifest.py")

# CIRCUITPY-CHANGE: Do not include extmod/aysncio
# Bluetooth LE between simulated boards (js/devices/ble.mjs), as _bleio.
module("_bleio.py", "../../modules/ble_sim", opt=3)
