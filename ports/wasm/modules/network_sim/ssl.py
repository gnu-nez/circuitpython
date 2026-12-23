# SPDX-License-Identifier: MIT
"""ssl for the simulator: TLS is done by the network bridge (with real
certificate checks), so a wrapped socket just asks the bridge for TLS.
See README.md."""

CERT_NONE = 0
CERT_OPTIONAL = 1
CERT_REQUIRED = 2


class SSLSocket:
    """A TLS socket: a socketpool socket that connects with TLS."""

    def __init__(self, sock, server_hostname=None):
        self._sock = sock
        sock._tls = True
        sock._server_hostname = server_hostname
        self.server_hostname = server_hostname

    # The socket's calls, each passed on by a method of its own.  (They were passed on by
    # __getattr__, which hands back a bound method: calling one goes through C, and below a C
    # caller time.sleep() can't pause without JSPI, so every wait of a TLS socket (connect,
    # recv_into) busy-waited while the host, which opens the connection and brings the data,
    # couldn't run: each ended in its timeout.  A method of the class is called inline.)
    def settimeout(self, value):
        return self._sock.settimeout(value)

    def setblocking(self, flag):
        return self._sock.setblocking(flag)

    def setsockopt(self, level, optname, value):
        return self._sock.setsockopt(level, optname, value)

    def connect(self, address):
        return self._sock.connect(address)

    def bind(self, address):
        return self._sock.bind(address)

    def listen(self, backlog=0):
        return self._sock.listen(backlog)

    def accept(self):
        return self._sock.accept()

    def send(self, data):
        return self._sock.send(data)

    def sendall(self, data):
        return self._sock.sendall(data)

    def sendto(self, data, address):
        return self._sock.sendto(data, address)

    def recv_into(self, buffer, bufsize=0):
        return self._sock.recv_into(buffer, bufsize)

    def recvfrom_into(self, buffer):
        return self._sock.recvfrom_into(buffer)

    def close(self):
        return self._sock.close()

    def __getattr__(self, name):            # anything else (type, family, proto, ...)
        return getattr(self._sock, name)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self._sock.close()


class SSLContext:
    def __init__(self):
        self.check_hostname = True
        self.verify_mode = CERT_REQUIRED

    def load_verify_locations(self, cafile=None, capath=None, cadata=None):
        pass

    def set_default_verify_paths(self):
        pass

    def load_cert_chain(self, certfile, keyfile):
        pass

    def wrap_socket(self, sock, server_side=False, server_hostname=None):
        return SSLSocket(sock, server_hostname)


def create_default_context():
    return SSLContext()
