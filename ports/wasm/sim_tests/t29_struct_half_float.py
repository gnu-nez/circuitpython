# struct's half-float "e" (IEEE 754 binary16), with the core's encoder fixed
# (py/binary.c, CIRCUITPY-CHANGE): round trips in both byte orders, rounding
# up across an exponent (32767.9 -> 32768.0, 2047.9 -> 2048.0: the carry used
# to be lost), ties to even, subnormals, overflow to infinity (1e9 used to
# pack as -0.2327881), NaN kept, pack_into/unpack_from and calcsize.  Each
# packed value is the same as CPython's (which raises OverflowError instead
# of giving infinity).
import struct
for v in (0.0, 1.5, -2.25, 65504.0, 6.1035156e-05, 32767.9, 2047.9, 1.00048828125, 1.00146484375, 5.9604645e-08, 3e-08, 65519.0, 70000.0, 1e9, -1e9):
    b = struct.pack("<e", v)
    print(v, b, struct.unpack("<e", b)[0], struct.unpack(">e", struct.pack(">e", v))[0])
nan = struct.unpack("<e", struct.pack("<e", float("nan")))[0]
print(struct.unpack("<e", b"\x00\x7c"), struct.unpack("<e", b"\x00\xfc"), nan != nan)
buf = bytearray(6)
struct.pack_into("<eee", buf, 0, 1.0, 0.5, -0.25)
print(buf, struct.unpack_from("<ee", buf, 2), struct.calcsize("e"), struct.calcsize("<3e"))
