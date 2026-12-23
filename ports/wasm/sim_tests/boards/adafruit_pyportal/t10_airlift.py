# The ESP32 through the core's _airlift (new in 11 on the PyPortal): claimed with _airlift.init(), ESP32SPI made
# with no pins sends its commands through _airlift.transact.  socketpool's SocketPool takes only the core's own
# network (the web workflow's), which Python can't reach; hashlib is there for the web workflow too.
import _airlift, hashlib, socketpool
from adafruit_esp32spi import adafruit_esp32spi
print("active", _airlift.active(), "sockets", _airlift.MAX_SOCKETS)
_airlift.init()
print("active", _airlift.active())
esp = adafruit_esp32spi.ESP_SPIcontrol()
print("status", esp.status, "firmware", esp.firmware_version)
print("MAC", ":".join("%02X" % b for b in esp.MAC_address))
try:
    esp.connect_AP("my-network", "secret")
except ConnectionError as e:
    print("connect:", e)
print("transact", _airlift.transact(0x37))
try:
    socketpool.SocketPool(None)
except ValueError as e:
    print("SocketPool:", e)
print("sha256", hashlib.new("sha256", b"abc").digest()[:8].hex())
_airlift.release()
print("active", _airlift.active())
