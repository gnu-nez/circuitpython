# SPDX-License-Identifier: MIT
"""socketpool for the simulator: sockets through the network bridge (_simnet).

Without a connection (network off, or Wi-Fi not joined) names don't resolve
(gaierror -2) and connections fail (EHOSTUNREACH), as on a board.  See
README.md for waiting and timeouts.
"""

import errno
import time
import _simnet

_EHOSTUNREACH = getattr(errno, "EHOSTUNREACH", 113)
_ENOTCONN = getattr(errno, "ENOTCONN", 107)
_ETIMEDOUT = getattr(errno, "ETIMEDOUT", 116)
_EAGAIN = getattr(errno, "EAGAIN", 11)
_POLL = 0.005


def _online(pool):
    import wifi
    return _simnet.enabled() and wifi.radio.connected


def _wait(check, timeout):
    """Poll check() until it returns something other than None; time.sleep lets the bridge work."""
    start = time.monotonic()
    while True:
        value = check()
        if value is not None:
            return value
        if timeout is not None and time.monotonic() - start >= timeout:
            raise OSError(_ETIMEDOUT)
        time.sleep(_POLL)


class Socket:
    """A TCP or UDP socket."""

    def __init__(self, pool, family, type_, proto):
        self._pool, self.family, self.type, self.proto = pool, family, type_, proto
        self._timeout = None
        self._id = None
        self._tls = False
        self._server_hostname = None
        self._closed = False

    def settimeout(self, value):
        self._timeout = value

    def setblocking(self, flag):
        self._timeout = None if flag else 0

    def setsockopt(self, level, optname, value):
        pass

    def _open(self, host, port):
        if not _online(self._pool):
            raise OSError(_EHOSTUNREACH)
        udp = self.type == SocketPool.SOCK_DGRAM
        self._id = _simnet.open(udp, str(host), int(port), self._tls, self._server_hostname)
        state = _wait(lambda: None if _simnet.state(self._id) == 0 else _simnet.state(self._id),
                      None if self._timeout is None else max(self._timeout, 0.001))
        if state != 1:                  # failed, or closed before it opened
            _simnet.close(self._id)
            self._id = None
            raise OSError(-state if state < 0 else getattr(errno, "ECONNREFUSED", 111))

    def connect(self, address):
        self._open(*address[:2])

    def bind(self, address):
        pass

    def listen(self, backlog=0):
        raise OSError(getattr(errno, "EOPNOTSUPP", 95))

    def accept(self):
        raise OSError(_EAGAIN)

    def send(self, data):
        if self._id is None:
            raise OSError(_ENOTCONN)
        n = _simnet.send(self._id, data)
        if n < 0:
            raise OSError(-n)
        return n

    def sendall(self, data):
        view = memoryview(data)
        while view:
            n = self.send(view)
            view = view[n:]

    def sendto(self, data, address):
        if self._id is None:
            self._open(*address[:2])
        n = _simnet.send(self._id, data, str(address[0]), int(address[1]))
        if n < 0:
            raise OSError(-n)
        return n

    def recv_into(self, buffer, bufsize=0):
        if self._id is None:
            raise OSError(_ENOTCONN)
        nbytes = bufsize or len(buffer)

        def check():
            n = _simnet.recv_into(self._id, buffer, nbytes)
            if n >= 0:
                return n
            if n == -_EAGAIN:
                if self._timeout == 0:
                    raise OSError(_EAGAIN)
                return None
            raise OSError(-n)
        return _wait(check, self._timeout)

    def recvfrom_into(self, buffer):
        n = self.recv_into(buffer)
        return n, (self._host_port() if self._id is not None else None)

    def _host_port(self):
        return ("0.0.0.0", 0)

    def close(self):
        if self._id is not None:
            _simnet.close(self._id)
            self._id = None
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


class SocketPool:
    """Sockets on the radio."""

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
        host = str(host)
        parts = host.split(".")
        if len(parts) == 4 and all(p.isdigit() and int(p) < 256 for p in parts):
            return [(self.AF_INET, type or self.SOCK_STREAM, proto, "", (host, port))]
        if not _online(self):
            raise SocketPool.gaierror(self.EAI_NONAME, "Name or service not known")
        rid = _simnet.resolve(host)
        try:
            addrs = _wait(lambda: _simnet.result(rid), 10)
        except OSError:
            addrs = -1
        if isinstance(addrs, int) or not addrs:
            raise SocketPool.gaierror(self.EAI_NONAME, "Name or service not known")
        # The name, not the address, goes to the bridge, so its lists and
        # TLS (SNI, certificates) see the host the program asked for.
        return [(self.AF_INET, type or self.SOCK_STREAM, proto, host, (host, port))]
