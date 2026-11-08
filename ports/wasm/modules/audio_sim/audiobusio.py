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
    """I2S audio out (the Galactic Unicorn's speaker): plays through _simaudio,
    with the real timing, as audioio.AudioOut does here."""

    def __init__(self, bit_clock, word_select, data, *, main_clock=None, left_justified=False):
        self._sample = None
        self._loop = False
        self._ends = 0.0
        self._paused_left = None
        self._id = None
        self._deinited = False

    def play(self, sample, *, loop=False):
        import time
        import _simaudio
        self.stop()
        self._sample, self._loop, self._paused_left = sample, loop, None
        frames = sample._frames() if hasattr(sample, "_frames") else 0
        self._ends = time.monotonic() + frames / max(1, sample.sample_rate)
        if hasattr(sample, "_encoded"):
            data, kind, ms = sample._encoded()
            self._id = _simaudio.play_encoded(data, kind, loop, ms)
        elif hasattr(sample, "_pcm"):
            self._id = _simaudio.play(*sample._pcm(), loop)

    def stop(self):
        if self._id is not None:
            import _simaudio
            _simaudio.stop(self._id)
            self._id = None
        self._sample = None
        self._paused_left = None

    def pause(self):
        import time
        if self.playing:
            self._paused_left = max(0.0, self._ends - time.monotonic())

    def resume(self):
        import time
        if self._paused_left is not None:
            self._ends = time.monotonic() + self._paused_left
            self._paused_left = None

    @property
    def playing(self):
        import time
        if self._sample is None:
            return False
        if self._loop or self._paused_left is not None:
            return True
        if time.monotonic() >= self._ends:
            self._sample = None
            self._id = None
            return False
        return True

    @property
    def paused(self):
        return self._sample is not None and self._paused_left is not None

    def deinit(self):
        self.stop()
        self._deinited = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
