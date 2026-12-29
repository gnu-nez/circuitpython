# SPDX-License-Identifier: MIT
"""ssl for the simulator: TLS is done by the network bridge (with real
certificate checks), so a wrapped socket just asks the bridge for TLS.
The names, arguments and messages are CircuitPython's (shared-bindings/ssl).
See README.md."""


from socketpool import _args


class SSLSocket:
    """A TLS socket: a socketpool socket that connects with TLS."""

    def __init__(self, sock, server_hostname):
        self._sock = sock
        sock._tls = True
        sock._server_hostname = server_hostname

    # The socket's calls, each passed on by a method of its own (a method of the class is called inline, so a wait
    # inside it can pause the VM; see README.md).
    def settimeout(self, *args, **kw):
        value, = _args(args, kw, 1, 1)
        return self._sock.settimeout(value)

    def setblocking(self, *args, **kw):
        flag, = _args(args, kw, 1, 1)
        return self._sock.setblocking(flag)

    def setsockopt(self, *args, **kw):
        level, optname, value = _args(args, kw, 3, 3)
        return self._sock.setsockopt(level, optname, value)

    def connect(self, *args, **kw):
        address, = _args(args, kw, 1, 1)
        return self._sock.connect(address)

    def bind(self, *args, **kw):
        address, = _args(args, kw, 1, 1)
        return self._sock.bind(address)

    def listen(self, *args, **kw):
        backlog, = _args(args, kw, 1, 1)
        return self._sock.listen(backlog)

    def accept(self, *args, **kw):
        _args(args, kw, 0, 0)
        return self._sock.accept()

    def send(self, *args, **kw):
        data, = _args(args, kw, 1, 1)
        return self._sock.send(data)

    def recv_into(self, *args, **kw):
        buffer, bufsize = _args(args, kw, 1, 2, (0,))
        return self._sock.recv_into(buffer, bufsize)

    def close(self, *args, **kw):
        _args(args, kw, 0, 0)
        return self._sock.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self._sock.close()


class SSLContext:
    """Settings for TLS connections."""

    def __init__(self):
        self._check_hostname = True

    @property
    def check_hostname(self):
        return self._check_hostname

    @check_hostname.setter
    def check_hostname(self, value):
        self._check_hostname = bool(value)

    def load_verify_locations(self, cafile=None, capath=None, cadata=None):
        if cafile is not None:
            raise NotImplementedError("cafile")
        if capath is not None:
            raise NotImplementedError("capath")

    def set_default_verify_paths(self):
        pass

    def load_cert_chain(self, certfile, keyfile=None):
        pass

    def wrap_socket(self, sock, *, server_side=False, server_hostname=None):
        if server_side and server_hostname is not None:
            raise ValueError("Server side context cannot have hostname")
        if sock.type != 1:
            raise RuntimeError("Invalid socket for TLS")
        return _SSLSocket(sock, server_hostname)


def create_default_context():
    return SSLContext()


_SSLSocket = SSLSocket
del SSLSocket
