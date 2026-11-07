# SPDX-License-Identifier: MIT
"""rotaryio for the simulator: IncrementalEncoder on two pins (quadrature).

The C module counts every edge in an interrupt; this one reads the two pins
each time `position` is asked for, so it follows an encoder turned no
faster than the program reads it.  (A rotary-encoder device model, and the
page and MCP controls to turn it, are a FUTURE-WORK item.)
"""

import digitalio

# Gray-code steps: (previous AB, new AB) -> +1 / -1 quarter steps.
_STEP = {(0, 1): 1, (1, 3): 1, (3, 2): 1, (2, 0): 1, (1, 0): -1, (3, 1): -1, (2, 3): -1, (0, 2): -1}


class IncrementalEncoder:
    def __init__(self, pin_a, pin_b, divisor=4):
        self._a = digitalio.DigitalInOut(pin_a)
        self._b = digitalio.DigitalInOut(pin_b)
        for p in (self._a, self._b):
            p.switch_to_input(pull=digitalio.Pull.UP)
        self.divisor = divisor
        self._state = self._read()
        self._quarters = 0

    def _read(self):
        return (self._a.value << 1) | self._b.value

    @property
    def position(self):
        new = self._read()
        self._quarters += _STEP.get((self._state, new), 0)
        self._state = new
        return self._quarters // self.divisor

    @position.setter
    def position(self, value):
        self._quarters = value * self.divisor

    def deinit(self):
        self._a.deinit()
        self._b.deinit()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
