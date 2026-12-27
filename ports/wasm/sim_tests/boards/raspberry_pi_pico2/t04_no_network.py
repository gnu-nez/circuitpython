# No Wi-Fi chip: the network modules aren't there, as the real Pico 2's firmware hasn't them (nor hmac, which
# CircuitPython turns on only with ssl); hashlib is (CircuitPython's own, as on the Pico 2 W).
for name in ("wifi", "socketpool", "ssl", "ipaddress", "mdns", "cyw43", "hmac"):
    try:
        __import__(name)
        print(name, "imported")
    except ImportError:
        print(name, "no")
import hashlib
print("hashlib", hashlib.new("sha256", b"abc").digest().hex()[:16])
