# SPDX-License-Identifier: MIT
"""usb_midi for the simulator: one MIDI in and one MIDI out port.

Nothing arrives on the input; each write to the output is kept
(usb_midi._sent, a list of bytes, newest last) for tests and tools.  Same names as the C module.
"""

_sent = []


class PortIn:
    def read(self, nbytes=None):
        return b""

    def readinto(self, buf, nbytes=None):
        return 0


class PortOut:
    def write(self, buf):
        _sent.append(bytes(buf))
        del _sent[:-64]
        return len(buf)


ports = (PortIn(), PortOut())


def enable():
    pass


def disable():
    global ports
    ports = ()


def set_names(**kwargs):
    pass
