# SPDX-License-Identifier: MIT
"""ipaddress for the simulator (CircuitPython's subset): IPv4Address and ip_address()."""


class IPv4Address:
    """An IPv4 address, from 'a.b.c.d', an int or 4 bytes."""

    def __init__(self, address):
        if isinstance(address, IPv4Address):
            self._packed = address._packed
        elif isinstance(address, int):
            self._packed = bytes(((address >> s) & 0xFF) for s in (24, 16, 8, 0))
        elif isinstance(address, (bytes, bytearray)):
            if len(address) != 4:
                raise ValueError("Address must be 4 bytes long")
            self._packed = bytes(address)
        elif isinstance(address, str):
            parts = address.split(".")
            if len(parts) != 4 or not all(p.isdigit() and int(p) < 256 for p in parts):
                raise ValueError("Not a valid IP string")
            self._packed = bytes(int(p) for p in parts)
        else:
            raise ValueError("Only int or string supported for ip")

    @property
    def packed(self):
        return self._packed

    @property
    def version(self):
        return 4

    def __eq__(self, other):
        return isinstance(other, IPv4Address) and other._packed == self._packed

    def __hash__(self):
        return hash(self._packed)

    def __str__(self):
        return ".".join(str(b) for b in self._packed)

    def __repr__(self):
        return "IPv4Address('{}')".format(self)


def ip_address(obj):
    """Return a matching IPv4Address for the given address."""
    return IPv4Address(obj)
