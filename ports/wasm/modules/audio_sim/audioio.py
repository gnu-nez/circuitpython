# SPDX-License-Identifier: MIT
"""audioio for the simulator: AudioOut plays silently, with the real timing.

See modules/audio_sim/README.md.
"""

import time


class AudioOut:
    """Audio output on a DAC pin (the CPX's speaker is on board.SPEAKER, A0)."""

    def __init__(self, left_channel, *, right_channel=None, quiescent_value=0x8000):
        self.left_channel, self.right_channel = left_channel, right_channel
        self._sample = None
        self._loop = False
        self._ends = 0.0
        self._paused_left = None
        self._deinited = False

    def _check(self):
        if self._deinited:
            raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")

    def play(self, sample, *, loop=False):
        self._check()
        self._sample, self._loop, self._paused_left = sample, loop, None
        frames = sample._frames() if hasattr(sample, "_frames") else 0
        self._ends = time.monotonic() + frames / max(1, sample.sample_rate)

    def stop(self):
        self._sample = None
        self._paused_left = None

    def pause(self):
        if self.playing:
            self._paused_left = max(0.0, self._ends - time.monotonic())

    def resume(self):
        if self._paused_left is not None:
            self._ends = time.monotonic() + self._paused_left
            self._paused_left = None

    @property
    def playing(self):
        self._check()
        if self._sample is None:
            return False
        if self._loop or self._paused_left is not None:
            return True
        if time.monotonic() >= self._ends:
            self._sample = None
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
