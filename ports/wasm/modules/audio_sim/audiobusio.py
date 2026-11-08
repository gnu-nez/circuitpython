# SPDX-License-Identifier: MIT
"""audiobusio for the simulator: PDMIn (a PDM microphone) and I2SOut.

PDMIn.record() fills the buffer from the board's microphone through
_simaudio.record (js/devices/microphone.mjs): the user's real microphone
when the page has it on, else a tone as loud as the sound slider (MCP's
sensor sound).  Samples are unsigned around the midpoint, at the sample rate
asked for, 8- or 16-bit by the buffer's type ('B' or 'H'), as on a board.
"""

import _simaudio


class PDMIn:
    def __init__(self, clock_pin, data_pin, *, sample_rate=16000, bit_depth=8, mono=True,
                 oversample=64, startup_delay=0.11):
        if bit_depth not in (8, 16):
            raise ValueError("bit_depth must be 8 or 16")
        self.sample_rate, self.bit_depth = sample_rate, bit_depth
        self._deinited = False

    def record(self, destination, destination_length):
        if self._deinited:
            raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")
        return _simaudio.record(destination, destination_length, self.sample_rate)

    def deinit(self):
        self._deinited = True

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
        if hasattr(sample, "_attach_output"):              # an audiomixer.Mixer: its voices play
            self._sample, self._loop, self._paused_left = sample, True, None
            sample._attach_output(self)
            return
        self._sample, self._loop, self._paused_left = sample, loop, None
        frames = sample._frames() if hasattr(sample, "_frames") else 0
        self._ends = time.monotonic() + frames / max(1, sample.sample_rate)
        if hasattr(sample, "_encoded"):
            data, kind, ms = sample._encoded()
            self._id = _simaudio.play_encoded(data, kind, loop, ms)
        elif hasattr(sample, "_pcm"):
            self._id = _simaudio.play(*sample._pcm(), loop)

    def stop(self):
        if self._sample is not None and hasattr(self._sample, "_detach_output"):
            self._sample._detach_output()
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
