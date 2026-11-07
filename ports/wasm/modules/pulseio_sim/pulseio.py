# SPDX-License-Identifier: MIT
"""pulseio for the simulator: PulseIn (nothing received yet) and PulseOut.

IR and other pulse trains aren't simulated yet; sent pulses are kept
(pulseio._sent) for tests and tools.  Same names and errors as the C module.
"""

_sent = []


class PulseIn:
    def __init__(self, pin, maxlen=2, *, idle_state=False):
        self.pin, self.maxlen, self.idle_state = pin, maxlen, idle_state
        self._pulses = []
        self.paused = False

    def popleft(self):
        if not self._pulses:
            raise IndexError("pop from empty PulseIn")
        return self._pulses.pop(0)

    def clear(self):
        self._pulses = []

    def pause(self):
        self.paused = True

    def resume(self, trigger_duration=0):
        self.paused = False

    def __len__(self):
        return len(self._pulses)

    def __bool__(self):
        return bool(self._pulses)

    def __getitem__(self, i):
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
        _sent.append(list(pulses))
        del _sent[:-16]

    def deinit(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
