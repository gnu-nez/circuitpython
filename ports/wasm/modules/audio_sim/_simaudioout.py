# SPDX-License-Identifier: MIT
"""The simulator's audio output, shared by audioio.AudioOut (a DAC) and
audiopwmio.PWMAudioOut (PWM, as on the nRF52840 and RP2040), with the real timing.  The samples go
to the page through _simaudio (WebAudio), or are noted by other hosts.

See modules/audio_sim/README.md.
"""

import time
import _simaudio


class AudioOut:
    """Audio output on a DAC pin (the CPX's speaker is on board.SPEAKER, A0)."""

    def __init__(self, left_channel, *, right_channel=None, quiescent_value=0x8000):
        self.left_channel, self.right_channel = left_channel, right_channel
        self._sample = None
        self._loop = False
        self._ends = 0.0
        self._paused_left = None
        self._deinited = False
        self._id = None

    def _check(self):
        if self._deinited:
            raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")

    def play(self, sample, *, loop=False):
        self._check()
        self.stop()
        if hasattr(sample, "_attach_output"):              # an audiomixer.Mixer: its voices play
            self._sample, self._loop, self._paused_left = sample, True, None
            sample._attach_output(self)
            return
        self._sample, self._loop, self._paused_left = sample, loop, None
        frames = sample._frames() if hasattr(sample, "_frames") else 0
        self._ends = time.monotonic() + frames / max(1, sample.sample_rate)
        if hasattr(sample, "_encoded"):                   # an MP3: the host decodes it
            data, kind, ms = sample._encoded()
            self._id = _simaudio.play_encoded(data, kind, loop, ms)
        elif hasattr(sample, "_pcm"):
            self._id = _simaudio.play(*sample._pcm(), loop)

    def stop(self):
        if self._sample is not None and hasattr(self._sample, "_detach_output"):
            self._sample._detach_output()
        if self._id is not None:
            _simaudio.stop(self._id)
            self._id = None
        self._sample = None
        self._paused_left = None

    def pause(self):
        if self.playing:
            self._paused_left = max(0.0, self._ends - time.monotonic())
            if self._id is not None:
                _simaudio.pause(self._id, True)

    def resume(self):
        if self._paused_left is not None:
            self._ends = time.monotonic() + self._paused_left
            self._paused_left = None
            if self._id is not None:
                _simaudio.pause(self._id, False)

    @property
    def playing(self):
        self._check()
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
