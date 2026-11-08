# SPDX-License-Identifier: MIT
"""usb_cdc for the simulator: the USB serial channels.

console is the REPL's serial port (what print() writes and input() reads);
data is the second channel boot.py can turn on with enable(data=True), for a
program's own serial traffic.  Here data is always there (the simulator has
no boot.py-time USB set-up): what a program writes to it goes to the host's
log, and it reads nothing unless the host feeds it.  Same names as the C
module.
"""

import sys


class Serial:
    def __init__(self, name):
        self._name = name
        self._in = bytearray()
        self.timeout = 1.0
        self.write_timeout = None

    @property
    def connected(self):
        return True

    @property
    def in_waiting(self):
        return len(self._in)

    @property
    def out_waiting(self):
        return 0

    def read(self, size=-1):
        if not self._in:
            return b""
        n = len(self._in) if size is None or size < 0 else min(size, len(self._in))
        out = bytes(self._in[:n])
        self._in = self._in[n:]
        return out

    def readinto(self, buf):
        data = self.read(len(buf))
        buf[:len(data)] = data
        return len(data)

    def readline(self, size=-1):
        i = self._in.find(b"\n")
        return self.read(i + 1 if i >= 0 else size)

    def readlines(self):
        out = []
        while self._in:
            out.append(self.readline())
        return out

    def write(self, buf):
        data = bytes(buf)
        if self._name == "console":
            sys.stdout.write(data.decode("utf-8", "replace"))
        return len(data)

    def flush(self):
        pass

    def reset_input_buffer(self):
        self._in = bytearray()

    def reset_output_buffer(self):
        pass

    def _feed(self, data):
        self._in.extend(data)


console = Serial("console")
data = Serial("data")


def enable(*, console=True, data=False):  # noqa: A002 (the C module's names)
    pass


def disable():
    pass
