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
_HTTP_METHODS = (b"GET", b"POST", b"PUT", b"DELETE", b"PATCH", b"HEAD", b"OPTIONS")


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
        self._ahead = b""          # a reply's first bytes, read while send() waited for them (below)
        self._request = b""        # what's been sent since the last whole HTTP request
        self._bound = None         # bind()'s address, for listen()
        self._listening = None     # a listening socket's id (listen)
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
        self._bound = (str(address[0]), int(address[1]))

    # A server: its connections come from the host's visitors (the page, MCP, a test: the network
    # bridge's visit()), as from a browser on the board's Wi-Fi network.
    def listen(self, backlog=0):
        if self._bound is None:
            raise OSError(getattr(errno, "EINVAL", 22))
        import wifi
        own_ap = wifi.radio.ap_active          # the board's own access point: its stations reach it, network on or off
        if not own_ap and not _online(self._pool):
            raise OSError(_EHOSTUNREACH)
        n = _simnet.listen(self._bound[1], own_ap)
        if n < 0:
            raise OSError(-n)
        self._listening = n

    def accept(self):
        if self._listening is None:
            raise OSError(getattr(errno, "EINVAL", 22))

        def check():
            n = _simnet.accept(self._listening)
            if n is None:
                if self._timeout == 0:
                    raise OSError(_EAGAIN)
                return None
            if n < 0:
                raise OSError(-n)
            return n
        cid = _wait(check, self._timeout)
        conn = Socket(self._pool, self.family, self.type, self.proto)
        conn._id = cid
        return conn, ("192.168.4.10", 49152 + cid % 16384)

    def send(self, data):
        if self._id is None:
            raise OSError(_ENOTCONN)
        n = _simnet.send(self._id, data)
        if n < 0:
            raise OSError(-n)
        if self.type == SocketPool.SOCK_STREAM and self._timeout != 0:
            self._await_reply(bytes(memoryview(data)[:n]))
        return n

    # A whole HTTP request sent: wait here for the reply's first bytes, and keep them for
    # recv_into.  Here, called from the program's own code, the wait is a pause, and the host
    # can bring the reply meanwhile.  adafruit_requests reads the reply in a constructor
    # (Response.__init__), which runs from C, where without JSPI a wait can't pause: it
    # busy-waited while the host, which brings the data, couldn't run, until the socket's
    # timeout (60 s for adafruit_requests).  Only an HTTP request (a method, the blank line,
    # all of its body) waits; other protocols (MQTT) send and read as before.
    def _await_reply(self, sent):
        req = self._request + sent
        if len(req) > 65536:
            req = b""
        self._request = req
        end = req.find(b"\r\n\r\n")
        if end < 0:
            return
        if req[:req.find(b" ")] not in _HTTP_METHODS:
            self._request = b""
            return
        length = 0
        for line in req[:end].split(b"\r\n")[1:]:
            name, _, value = line.partition(b":")
            if name.strip().lower() == b"content-length":
                try:
                    length = int(value.strip())
                except ValueError:
                    length = 0
        if len(req) < end + 4 + length:
            return                  # the body isn't all sent yet
        self._request = req[end + 4 + length:]
        buf = bytearray(1024)

        def check():
            n = _simnet.recv_into(self._id, buf, len(buf))
            if n > 0:
                self._ahead += bytes(buf[:n])
                return n
            if n == 0:
                return 0            # closed: recv_into says so in turn
            if n == -_EAGAIN:
                return None
            raise OSError(-n)
        try:
            _wait(check, self._timeout)
        except OSError:
            pass                    # recv_into meets the timeout or the error again, as before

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
        if self._ahead:             # the reply's first bytes, read while send() waited
            n = min(nbytes, len(self._ahead))
            buffer[:n] = self._ahead[:n]
            self._ahead = self._ahead[n:]
            return n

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
        if self._listening is not None:
            _simnet.close(self._listening)
            self._listening = None
        if self._id is not None:
            _simnet.close(self._id)
            self._id = None
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


# What the bridge answers a ping with: a reply after this long, from every address it can reach.  (It can't send
# ICMP itself: a browser can't at all, Node only as an administrator.)
_ECHO_RTT = 0.02


def _checksum(data):
    if len(data) % 2:
        data = data + b"\x00"
    s = 0
    for i in range(0, len(data), 2):
        s += (data[i] << 8) | data[i + 1]
    while s >> 16:
        s = (s & 0xFFFF) + (s >> 16)
    return ~s & 0xFFFF


def _ipv4(host):
    parts = host.split(".")
    if len(parts) == 4 and all(p.isdigit() and int(p) < 256 for p in parts):
        return bytes(int(p) for p in parts)
    return None


class _RawSocket:
    """A raw socket (SOCK_RAW): ICMP echo requests are answered as the bridge answers a ping (README.md, Raw
    sockets), each reply a whole IPv4 packet, its header first, as lwIP's raw sockets hand it back; anything else
    goes nowhere and nothing comes back."""

    def __init__(self, pool, family, type_, proto):
        self._pool, self.family, self.type, self.proto = pool, family, type_, proto
        self._timeout = None
        self._peer = None              # connect()'s address
        self._replies = []             # (when, packet, source)
        self._closed = False

    def settimeout(self, value):
        self._timeout = value

    def setblocking(self, flag):
        self._timeout = None if flag else 0

    def setsockopt(self, level, optname, value):
        pass

    def connect(self, address):
        self._peer = address

    def send(self, data):
        if self._peer is None:
            raise OSError(_ENOTCONN)
        return self.sendto(data, self._peer)

    def sendto(self, data, address):
        if self._closed:
            raise OSError(getattr(errno, "EBADF", 9))
        if not _online(self._pool):
            raise OSError(_EHOSTUNREACH)
        data = bytes(data)
        host = str(address[0])
        ip = _ipv4(host)
        if ip is None:
            rid = _simnet.resolve(host)
            try:
                addrs = _wait(lambda: _simnet.result(rid), 10)
            except OSError:
                addrs = -1
            if isinstance(addrs, int) or not addrs:
                raise OSError(_EHOSTUNREACH)
            ip = _ipv4(str(addrs[0])) or bytes((10, 73, 0, 1))
        if self.proto == SocketPool.IPPROTO_ICMP and len(data) >= 8 and data[0] == 8 and data[1] == 0:
            icmp = bytearray(data)
            icmp[0] = 0                                    # an echo reply: the request's id, sequence and data
            icmp[2] = icmp[3] = 0
            c = _checksum(bytes(icmp))
            icmp[2], icmp[3] = c >> 8, c & 0xFF
            import wifi
            me = _ipv4(str(wifi.radio.ipv4_address)) or bytes((192, 168, 4, 2))
            total = 20 + len(icmp)
            head = bytearray(bytes((0x45, 0, total >> 8, total & 0xFF, 0, 0, 0, 0, 64, 1, 0, 0)) + ip + me)
            c = _checksum(bytes(head))
            head[10], head[11] = c >> 8, c & 0xFF
            self._replies.append((time.monotonic() + _ECHO_RTT, bytes(head) + bytes(icmp),
                                  "{}.{}.{}.{}".format(*ip)))
        return len(data)

    def recvfrom_into(self, buffer, nbytes=0):
        start = time.monotonic()
        while True:
            if self._replies and time.monotonic() >= self._replies[0][0]:
                _, packet, source = self._replies.pop(0)
                n = min(nbytes or len(buffer), len(buffer), len(packet))
                buffer[:n] = packet[:n]
                return n, (source, 0)
            if self._timeout == 0:
                raise OSError(_EAGAIN)
            if self._timeout is not None and time.monotonic() - start >= self._timeout:
                raise OSError(_ETIMEDOUT)
            time.sleep(_POLL)

    def recv_into(self, buffer, nbytes=0):
        return self.recvfrom_into(buffer, nbytes)[0]

    def close(self):
        self._replies = []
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
        if type == SocketPool.SOCK_RAW:
            return _RawSocket(self, family, type, proto)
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
