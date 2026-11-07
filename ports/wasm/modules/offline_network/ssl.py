# SPDX-License-Identifier: MIT
"""ssl for the simulator, offline: contexts and wrapped sockets, nothing to reach.

See modules/offline_network/README.md.
"""

CERT_NONE = 0
CERT_OPTIONAL = 1
CERT_REQUIRED = 2


class SSLSocket:
    """A TLS socket around an (offline) socketpool socket."""

    def __init__(self, sock, server_hostname=None):
        self._sock, self.server_hostname = sock, server_hostname

    def __getattr__(self, name):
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
