# SPDX-License-Identifier: MIT
"""audiobusio for the simulator: PDMIn (a PDM microphone).

The simulated microphone's loudness comes from the board: the page's sound
slider (or MCP) puts a level on the microphone's data pin, which this reads
as an analog value, and record() fills the buffer with a tone of that
loudness plus a little noise, around the midpoint.  I2SOut isn't simulated.
"""

import math
import analogio


class PDMIn:
    def __init__(self, clock_pin, data_pin, *, sample_rate=16000, bit_depth=8, mono=True,
                 oversample=64, startup_delay=0.11):
        if bit_depth not in (8, 16):
            raise ValueError("bit_depth must be 8 or 16")
        self.sample_rate, self.bit_depth = sample_rate, bit_depth
        self._level = analogio.AnalogIn(data_pin)
        self._phase = 0
        self._seed = 1

    def record(self, destination, destination_length):
        level = self._level.value / 65535               # 0 quiet .. 1 loud
        mid = 1 << (self.bit_depth - 1)
        amplitude = level * (mid - 1)
        for i in range(destination_length):
            self._seed = (self._seed * 1103515245 + 12345) & 0x7FFFFFFF
            noise = ((self._seed >> 16) % 7) - 3        # a little noise even when quiet
            self._phase += 1
            v = mid + amplitude * math.sin(self._phase * 0.35) + noise
            destination[i] = max(0, min(2 * mid - 1, int(v)))
        return destination_length

    def deinit(self):
        self._level.deinit()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()


class I2SOut:
    def __init__(self, *args, **kwargs):
        raise NotImplementedError("audiobusio.I2SOut isn't simulated")
