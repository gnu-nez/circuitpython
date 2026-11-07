# SPDX-License-Identifier: MIT
"""socketpool for the simulator, offline: sockets exist, but nothing is reachable.

getaddrinfo() can't resolve names (gaierror -2, as CircuitPython raises it
without a connection); connect() fails with EHOSTUNREACH.  Numeric addresses
resolve, so code can build them.  See modules/offline_network/README.md.
"""

import errno

_EHOSTUNREACH = getattr(errno, "EHOSTUNREACH", 113)
_ENOTCONN = getattr(errno, "ENOTCONN", 107)


class Socket:
    """A socket that can't reach anything (offline)."""

    def __init__(self, pool, family, type_, proto):
        self._pool, self.family, self.type, self.proto = pool, family, type_, proto
        self._timeout = None
        self._closed = False

    def settimeout(self, value):
        self._timeout = value

    def setblocking(self, flag):
        self._timeout = None if flag else 0

    def setsockopt(self, level, optname, value):
        pass

    def connect(self, address):
        raise OSError(_EHOSTUNREACH)

    def bind(self, address):
        pass

    def listen(self, backlog=0):
        pass

    def accept(self):
        raise OSError(errno.EAGAIN)

    def send(self, data):
        raise OSError(_ENOTCONN)

    sendall = send

    def sendto(self, data, address):
        raise OSError(_EHOSTUNREACH)

    def recv_into(self, buffer, bufsize=0):
        raise OSError(_ENOTCONN)

    def recvfrom_into(self, buffer):
        raise OSError(errno.EAGAIN)

    def close(self):
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


class SocketPool:
    """Sockets on the (offline) radio."""

    AF_INET = 2
    AF_INET6 = 10
    SOCK_STREAM = 1
    SOCK_DGRAM = 2
    SOCK_RAW = 3
    SOL_SOCKET = 0xFFF
    SO_REUSEADDR = 0x0004
    TCP_NODELAY = 1
    IPPROTO_IP = 0
    IPPROTO_ICMP = 1
    IPPROTO_TCP = 6
    IPPROTO_UDP = 17
    IPPROTO_IPV6 = 41
    IPPROTO_RAW = 255
    IP_MULTICAST_TTL = 5
    EAI_NONAME = -2

    class gaierror(OSError):
        pass

    def __init__(self, radio):
        self._radio = radio

    def socket(self, family=2, type=1, proto=0):
        return Socket(self, family, type, proto)

    def getaddrinfo(self, host, port, family=0, type=0, proto=0, flags=0):
        parts = str(host).split(".")
        if len(parts) == 4 and all(p.isdigit() and int(p) < 256 for p in parts):
            return [(self.AF_INET, type or self.SOCK_STREAM, proto, "", (str(host), port))]
        raise SocketPool.gaierror(self.EAI_NONAME, "Name or service not known")
