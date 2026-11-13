# SPDX-License-Identifier: MIT
"""pulseio for the simulator: PulseIn and PulseOut through _simpulse.

PulseIn collects the pulse lengths (µs) the device on its pin sends (on the
CPX, the IR receiver: the page's remote, or MCP's ir tool); PulseOut hands
what it sends to the device on its pin (the IR LED, which decodes NEC).
Sent pulses are also kept in pulseio._sent for tests.  Same names and
errors as the C module.
"""

import array
import _simpulse

_sent = []


class PulseIn:
    def __init__(self, pin, maxlen=2, *, idle_state=False):
        self.pin, self.maxlen, self.idle_state = pin, maxlen, idle_state
        self._pulses = []
        self._buf = array.array("H", [0] * 64)
        self.paused = False

    def _pull(self):
        if self.paused:
            _simpulse.read(self.pin, self._buf)          # pulses while paused are lost, as on a board
            return
        while True:
            n = _simpulse.read(self.pin, self._buf)
            if not n:
                return
            self._pulses.extend(self._buf[:n])
            if len(self._pulses) > self.maxlen:          # a full buffer drops the oldest
                del self._pulses[: len(self._pulses) - self.maxlen]

    def popleft(self):
        self._pull()
        if not self._pulses:
            raise IndexError("pop from empty PulseIn")
        return self._pulses.pop(0)

    def clear(self):
        self._pull()
        self._pulses = []

    def pause(self):
        self._pull()
        self.paused = True

    def resume(self, trigger_duration=0):
        self.paused = False

    def __len__(self):
        self._pull()
        return len(self._pulses)

    def __bool__(self):
        return len(self) > 0

    def __getitem__(self, i):
        self._pull()
        return self._pulses[i]

    def deinit(self):
        self._pulses = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()


class PulseOut:
    def __init__(self, pin, *, frequency=38000, duty_cycle=1 << 15):
        self.pin, self.frequency, self.duty_cycle = pin, frequency, duty_cycle

    def send(self, pulses):
        data = pulses if isinstance(pulses, array.array) else array.array("H", pulses)
        _simpulse.send(self.pin, data, self.frequency, self.duty_cycle)
        _sent.append(list(data))
        del _sent[:-16]

    def deinit(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
