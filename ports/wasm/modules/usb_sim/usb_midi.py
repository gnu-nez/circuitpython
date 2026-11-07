# SPDX-License-Identifier: MIT
"""usb_midi for the simulator: one MIDI in and one MIDI out port.

Nothing arrives on the input; each write to the output is kept
(usb_midi._sent, a list of bytes, newest last) for tests and tools.  Same names as the C module.
"""

_sent = []


# Like the C ports, these are streams: write(buf[, size]), read([nbytes]),
# readinto(buf[, nbytes]) (adafruit_midi calls write(data, len(data))).
class PortIn:
    def read(self, nbytes=None):
        return b""

    def readinto(self, buf, nbytes=None):
        return 0


class PortOut:
    def write(self, buf, size=None):
        data = bytes(buf) if size is None else bytes(buf)[:size]
        _sent.append(data)
        del _sent[:-64]
        return len(data)


ports = (PortIn(), PortOut())


def enable():
    pass


def disable():
    global ports
    ports = ()


def set_names(**kwargs):
    pass
