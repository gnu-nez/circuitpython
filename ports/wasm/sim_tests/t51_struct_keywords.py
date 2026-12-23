# struct is CircuitPython's own module (shared-bindings/struct), whose functions take keyword
# arguments: struct.unpack_from(fmt, buffer, offset=2), as adafruit_ntp calls it, raised TypeError
# with MicroPython's (py/modstruct.c), which the port built before.
import struct

packet = bytearray(48)
packet[2] = 6
print(struct.unpack_from("!B", packet, offset=2)[0])
b = struct.pack(">BHI", 1, 2, 3)
print(struct.unpack_from(">HI", b, offset=1), struct.unpack(">BHI", b), struct.calcsize(">BHI"))
buf = bytearray(8)
struct.pack_into("<HH", buf, 2, 0x1234, 0xABCD)
print(bytes(buf))
