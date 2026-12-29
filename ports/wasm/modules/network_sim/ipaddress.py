# SPDX-License-Identifier: MIT
"""ipaddress for the simulator: CircuitPython's subset (IPv4Address, ip_address()), as
shared-bindings/ipaddress does it: an int is the address as a 32-bit word in the chip's (little-endian) byte order,
so IPv4Address(0x7F000001) is 1.0.0.127; a string is four decimal octets; IPv4Address also takes 4 bytes."""


def _word(value):
    # mp_obj_get_int_maybe(): an int that doesn't fit a machine word (32 bits) doesn't convert.
    if not -0x80000000 <= value <= 0x7FFFFFFF:
        raise OverflowError("overflow converting long int to machine word")
    value &= 0xFFFFFFFF
    return bytes((value & 0xFF, (value >> 8) & 0xFF, (value >> 16) & 0xFF, value >> 24))


def _parse(text):
    parts = text.split(".")
    if len(parts) != 4:
        raise ValueError("Not a valid IP string")
    out = bytearray(4)
    for i, part in enumerate(parts):
        try:
            octet = int(part)               # (mp_parse_num_integer's rules, as the C uses)
        except ValueError:
            raise ValueError("Not a valid IP string")
        if not 0 <= octet <= 255:
            raise ValueError("Not a valid IP string")
        out[i] = octet
    return bytes(out)


class IPv4Address:
    """An IPv4 address."""

    def __init__(self, address):
        if isinstance(address, int):
            self._packed = _word(address)
        elif isinstance(address, str):
            self._packed = _parse(address)
        else:
            try:
                buf = memoryview(address)
            except TypeError:
                raise ValueError("Invalid address")
            if len(buf) != 4:
                raise ValueError("Address must be 4 bytes long")
            self._packed = bytes(buf)

    @property
    def packed(self):
        return self._packed

    def __eq__(self, other):
        return isinstance(other, IPv4Address) and other._packed == self._packed

    def __hash__(self):
        return hash(self._packed)

    def __repr__(self):
        return "%d.%d.%d.%d" % tuple(self._packed)


def ip_address(obj):
    """The IPv4Address for an int or a string."""
    if isinstance(obj, int):
        return IPv4Address(obj)
    if isinstance(obj, str):
        return IPv4Address(obj)
    raise ValueError("Only int or string supported for ip")
